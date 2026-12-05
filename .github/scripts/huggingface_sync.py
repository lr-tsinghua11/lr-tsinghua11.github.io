#!/usr/bin/env python3
"""Publish daily, public Hugging Face counters. No personal token is read or needed."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import datetime as dt
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlencode, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from zoneinfo import ZoneInfo

BRANCH = 'huggingface-data'
ZONE = ZoneInfo('Asia/Shanghai')
MAX_INTEGER = 2**53 - 1
ID = re.compile(r'[\w.-]+/[\w.-]+', re.ASCII)
PROJECT = re.compile(r'(models|datasets|series)/[\w.-]+/[\w.-]+', re.ASCII)


class InvalidData(ValueError):
    """A safe, public-facing error; response bodies and credentials stay out of logs."""


def integer(value):
    return type(value) is int and 0 <= value <= MAX_INTEGER


def valid_day(value):
    try:
        return isinstance(value, str) and dt.date.fromisoformat(value).isoformat() == value
    except ValueError:
        return False


def timestamp(value):
    try:
        result = dt.datetime.fromisoformat(value.replace('Z', '+00:00'))
        if result.utcoffset() is None:
            raise ValueError
        return result
    except (ValueError, AttributeError):
        raise InvalidData('Invalid observation time') from None


def variants(base):
    return (base, base + '-FP8', base + '-BF16')


def config_hash(config):
    return hashlib.sha256(json.dumps(config, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def validate_config(config):
    if not isinstance(config, dict) or set(config) != {'schema_version', 'repositories', 'series'} or config['schema_version'] != 1:
        raise InvalidData('Invalid project configuration')
    repositories, series = config['repositories'], config['series']
    if not isinstance(repositories, list) or not repositories or not all(
            isinstance(key, str) and PROJECT.fullmatch(key) and not key.startswith('series/') for key in repositories):
        raise InvalidData('Invalid repository list')
    if len(set(repositories)) != len(repositories) or not isinstance(series, dict):
        raise InvalidData('Duplicate or invalid projects')
    for key, item in series.items():
        if not PROJECT.fullmatch(key) or not key.startswith('series/') or not isinstance(item, dict) or set(item) != {'bases', 'required_members'}:
            raise InvalidData('Invalid series configuration')
        owner = key.split('/')[1]
        bases, required = item['bases'], item['required_members']
        if not isinstance(bases, list) or not bases or not all(isinstance(base, str) and ID.fullmatch(base) and base.startswith(owner + '/') for base in bases):
            raise InvalidData('Invalid base models')
        if len(set(bases)) != len(bases) or not isinstance(required, list) or not all(isinstance(member, str) for member in required):
            raise InvalidData('Invalid required models')
        allowed = {member for base in bases for member in variants(base)}
        if len(set(required)) != len(required) or not set(required).issubset(allowed):
            raise InvalidData('Unknown required model variant')
    return config


def validate_snapshot(data, config=None):
    fields = {'schema_version', 'source', 'timezone', 'date', 'observed_at', 'config_sha256', 'metrics'}
    if not isinstance(data, dict) or set(data) != fields or data['schema_version'] != 1 or data['source'] != 'Hugging Face' or data['timezone'] != 'Asia/Shanghai':
        raise InvalidData('Invalid download snapshot')
    observed = timestamp(data['observed_at'])
    if not valid_day(data['date']) or observed.astimezone(ZONE).date().isoformat() != data['date'] or observed > dt.datetime.now(dt.timezone.utc) + dt.timedelta(minutes=5):
        raise InvalidData('Invalid snapshot date')
    if not isinstance(data['config_sha256'], str) or not re.fullmatch(r'[a-f0-9]{64}', data['config_sha256']):
        raise InvalidData('Missing configuration checksum')
    metrics = data['metrics']
    if not isinstance(metrics, dict) or not metrics:
        raise InvalidData('Missing download metrics')
    for key, metric in metrics.items():
        if not PROJECT.fullmatch(key) or not isinstance(metric, dict) or metric.get('date') != data['date'] or not integer(metric.get('downloads')):
            raise InvalidData('Invalid download count')
        if key.startswith('series/'):
            if set(metric) != {'scope', 'downloads', 'date', 'bases', 'members'} or metric['scope'] != 'series':
                raise InvalidData('Invalid series count')
            bases, members = metric['bases'], metric['members']
            owner = key.split('/')[1]
            if not isinstance(bases, list) or not bases or not all(isinstance(base, str) and ID.fullmatch(base) and base.startswith(owner + '/') for base in bases):
                raise InvalidData('Invalid series bases')
            if len(set(bases)) != len(bases) or not isinstance(members, dict):
                raise InvalidData('Invalid series members')
            allowed = {member for base in bases for member in variants(base)}
            if not set(bases).issubset(members) or not set(members).issubset(allowed) or not all(integer(count) for count in members.values()) or sum(members.values()) != metric['downloads']:
                raise InvalidData('Incomplete or inconsistent series total')
        elif not {'downloads', 'date'}.issubset(metric) or not set(metric).issubset({'downloads', 'date', 'likes', 'monthly_downloads'}) or not all(integer(value) for field, value in metric.items() if field != 'date'):
            raise InvalidData('Unexpected repository fields')
    if config:
        validate_config(config)
        if data['config_sha256'] != config_hash(config) or set(metrics) != set(config['repositories']) | set(config['series']):
            raise InvalidData('Snapshot does not cover the configured projects')
        for key, series in config['series'].items():
            if metrics[key]['bases'] != series['bases'] or not set(series['required_members']).issubset(metrics[key]['members']):
                raise InvalidData('Snapshot is missing a required release')
    return data


def safe_api_url(url):
    parsed = urlsplit(url)
    return parsed.scheme == 'https' and parsed.netloc == 'huggingface.co' and bool(re.match(r'^/api/(models|datasets)(?:/|$)', parsed.path)) and not parsed.fragment


class PublicRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not safe_api_url(newurl):
            raise InvalidData('Unexpected API redirect')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch_json(url, attempts=3):
    if not safe_api_url(url):
        raise InvalidData('Only the public Hugging Face API is supported')
    # Deliberately no Authorization header, token lookup, cookie jar or .netrc.
    request = Request(url, headers={'Accept': 'application/json', 'Cache-Control': 'no-cache',
                                   'User-Agent': 'Learning-rate-public-downloads/1.0'})
    for attempt in range(attempts):
        try:
            with build_opener(PublicRedirect()).open(request, timeout=30) as response:
                return json.load(response), response.headers.get('Link', '')
        except HTTPError as exc:
            code = exc.code
            exc.close()
            if code not in (403, 408, 429) and code < 500:
                raise InvalidData(f'Public Hugging Face request failed (HTTP {code})') from None
            failure = f'Public Hugging Face request failed (HTTP {code})'
        except (URLError, TimeoutError, OSError):
            failure = 'Public Hugging Face request timed out or could not connect'
        except (ValueError, UnicodeError):
            raise InvalidData('Public Hugging Face returned invalid JSON') from None
        if attempt + 1 < attempts:
            time.sleep(min(10 * 2**attempt, 40))
    raise InvalidData(failure)


def fetch_series(key, attempts):
    _, owner, name = key.split('/')
    url = 'https://huggingface.co/api/models?' + urlencode({'author': owner, 'search': name, 'expand[]': 'downloadsAllTime', 'limit': 1000})
    visited, rows = set(), []
    while url:
        parsed = urlsplit(url)
        query = parse_qs(parsed.query)
        if not safe_api_url(url) or parsed.path != '/api/models' or query.get('author') != [owner] or query.get('search') != [name] or 'downloadsAllTime' not in query.get('expand[]', []) or url in visited or len(visited) >= 20:
            raise InvalidData('Incomplete or unexpected model pagination')
        visited.add(url)
        page, links = fetch_json(url, attempts)
        if not isinstance(page, list):
            raise InvalidData('Invalid model listing')
        rows.extend(page)
        next_link = next((part for part in re.split(r',(?=\s*<)', links) if re.search(r';\s*rel\s*=\s*["\']?next(?:["\';\s]|$)', part, re.I)), None)
        target = re.search(r'<([^>]+)>', next_link) if next_link else None
        if next_link and not target:
            raise InvalidData('Invalid model pagination link')
        url = urljoin(url, target[1]) if target else None
    return rows


def collect(config, previous=None, attempts=3, observed=None):
    validate_config(config)
    if previous:
        validate_snapshot(previous)

    def retrieve(key):
        if key.startswith('series/'):
            return key, fetch_series(key, attempts)
        query = urlencode({'expand[]': ['downloadsAllTime', 'downloads', 'likes']}, doseq=True)
        payload, _ = fetch_json('https://huggingface.co/api/' + key + '?' + query, attempts)
        if not isinstance(payload, dict) or payload.get('id') != key.split('/', 1)[1]:
            raise InvalidData('Repository identity is missing or does not match')
        return key, payload

    keys = [*config['repositories'], *config['series']]
    with ThreadPoolExecutor(max_workers=3) as pool:
        responses = dict(pool.map(retrieve, keys))
    observed = observed or dt.datetime.now(dt.timezone.utc)
    day = observed.astimezone(ZONE).date().isoformat()
    metrics = {}
    for key in config['repositories']:
        payload = responses[key]
        if not integer(payload.get('downloadsAllTime')):
            raise InvalidData('Missing all-time downloads; recent downloads cannot replace them')
        metrics[key] = {'downloads': payload['downloadsAllTime'], 'date': day}
        for source, destination in [('downloads', 'monthly_downloads'), ('likes', 'likes')]:
            if source in payload:
                if not integer(payload[source]):
                    raise InvalidData('Invalid optional public counter')
                metrics[key][destination] = payload[source]
    for key, series in config['series'].items():
        bases = series['bases']
        allowed = {member for base in bases for member in variants(base)}
        required = set(bases) | set(series['required_members'])
        if previous:
            required |= set(previous['metrics'].get(key, {}).get('members', {})) & allowed
        members = {}
        for row in responses[key]:
            if not isinstance(row, dict) or row.get('id') not in allowed:
                continue
            name, count = row['id'], row.get('downloadsAllTime')
            if not integer(count) or (name in members and members[name] != count):
                raise InvalidData('Invalid or conflicting model download counts')
            members[name] = count
        if not required.issubset(members):
            raise InvalidData('Model listing is incomplete; keeping the last complete snapshot')
        metrics[key] = {'scope': 'series', 'downloads': sum(members.values()), 'date': day,
                        'bases': list(bases), 'members': dict(sorted(members.items()))}
    return validate_snapshot({'schema_version': 1, 'source': 'Hugging Face', 'timezone': 'Asia/Shanghai',
                              'date': day, 'observed_at': observed.isoformat(), 'config_sha256': config_hash(config),
                              'metrics': metrics}, config)


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + '.tmp')
    temporary.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    temporary.replace(path)


def save_snapshot(folder, snapshot):
    validate_snapshot(snapshot)
    write_json(folder / 'observations' / (snapshot['date'] + '.json'), snapshot)
    write_json(folder / 'latest.json', snapshot)


def git(repo, *args, check=True):
    result = subprocess.run(['git', '-c', f'safe.directory={repo}', '-C', str(repo), *args],
                            capture_output=True, text=True, timeout=120)
    if check and result.returncode:
        # Git diagnostics may contain credential-bearing URLs supplied by a runner.
        raise InvalidData('Git operation failed; no stored download data was discarded')
    return result


def newest(left, right):
    validate_snapshot(left)
    validate_snapshot(right)
    first, second = timestamp(left['observed_at']), timestamp(right['observed_at'])
    if first == second and left != right:
        raise InvalidData('Conflicting observations share the same timestamp')
    return right if second > first else left


def reconcile_remote(repo):
    git(repo, 'fetch', 'origin', BRANCH)
    local = json.loads((repo / 'latest.json').read_text())
    remote = json.loads(git(repo, 'show', 'FETCH_HEAD:latest.json').stdout)
    latest = newest(local, remote)
    result = git(repo, '-c', 'user.name=huggingface-stats-bot', '-c', 'user.email=actions@users.noreply.github.com',
                 'merge', '--no-edit', '--no-commit', 'FETCH_HEAD', check=False)
    conflicts = git(repo, 'diff', '--name-only', '--diff-filter=U').stdout.splitlines()
    try:
        if result.returncode and not conflicts:
            raise InvalidData('Could not merge the download data branch')
        for name in conflicts:
            if name != 'latest.json' and not re.fullmatch(r'observations/\d{4}-\d{2}-\d{2}\.json', name):
                raise InvalidData('Unexpected data branch conflict')
            ours = json.loads(git(repo, 'show', ':2:' + name).stdout)
            theirs = json.loads(git(repo, 'show', ':3:' + name).stdout)
            merged = newest(ours, theirs)
            if name != 'latest.json' and name != 'observations/' + merged['date'] + '.json':
                raise InvalidData('Observation filename does not match its date')
            write_json(repo / name, merged)
        write_json(repo / 'latest.json', latest)
    except Exception:
        git(repo, 'merge', '--abort', check=False)
        raise
    return latest


def commit_data(repo):
    # An explicit allowlist keeps runner state, credentials and logs out of Git.
    git(repo, 'add', '--', 'latest.json', 'observations/')
    merging = git(repo, 'rev-parse', '-q', '--verify', 'MERGE_HEAD', check=False).returncode == 0
    if git(repo, 'diff', '--cached', '--quiet', check=False).returncode or merging:
        git(repo, '-c', 'user.name=huggingface-stats-bot', '-c', 'user.email=actions@users.noreply.github.com',
            'commit', '-m', 'Update daily public Hugging Face downloads')


def sync(repo, config, attempts=3, force=False):
    repo = Path(repo).resolve()
    validate_config(config)
    if git(repo, 'branch', '--show-current').stdout.strip() != BRANCH or git(repo, 'status', '--porcelain').stdout.strip():
        raise InvalidData('Use a clean, dedicated Hugging Face data checkout')
    latest = reconcile_remote(repo)
    commit_data(repo)
    day = dt.datetime.now(ZONE).date().isoformat()
    if force or latest['date'] != day or latest['config_sha256'] != config_hash(config):
        latest = newest(latest, collect(config, latest, attempts))
        save_snapshot(repo, latest)
        commit_data(repo)
    else:
        validate_snapshot(latest, config)
        print('Today already has a complete verified snapshot.', flush=True)
    for attempt in range(3):
        if not git(repo, 'push', 'origin', 'HEAD:' + BRANCH, check=False).returncode:
            return latest
        if attempt < 2:
            latest = reconcile_remote(repo)
            commit_data(repo)
    raise InvalidData('Could not publish download data after three attempts; local records are preserved')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--config', type=Path, required=True)
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument('--repository', type=Path)
    target.add_argument('--output', type=Path)
    parser.add_argument('--attempts', type=int, choices=range(1, 6), default=3)
    parser.add_argument('--force', action='store_true', help='Collect again even when today already has a record')
    args = parser.parse_args()
    try:
        config = validate_config(json.loads(args.config.read_text()))
        if args.repository:
            snapshot = sync(args.repository, config, args.attempts, args.force)
        else:
            previous = args.output / 'latest.json'
            snapshot = collect(config, json.loads(previous.read_text()) if previous.exists() else None, args.attempts)
            save_snapshot(args.output, snapshot)
        action = 'Published' if args.repository else 'Collected'
        print(f"{action} {len(snapshot['metrics'])} public Hugging Face metrics for {snapshot['date']}; observed {snapshot['observed_at']}.")
    except InvalidData as exc:
        print(f'::error::{exc}', file=sys.stderr)
        return 1
    except Exception:
        print('::error::Download update failed; keeping the last verified public snapshot.', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())

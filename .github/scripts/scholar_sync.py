#!/usr/bin/env python3
"""Collect once per Shanghai day and publish verified data without rebuilding the site."""
import argparse
import csv
import datetime as dt
import gzip
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
from zoneinfo import ZoneInfo

import scholar_crawl as scholar

REMOTE = 'git@github.com:lr-tsinghua11/lr-tsinghua11.github.io.git'
FILES = ['citations.json', 'summary.json', 'profile.json', 'papers.csv',
         'daily-observations.json', 'daily-observations.csv', 'daily-history.csv',
         'history-base.json', 'profiles/']


def git(repo, *args, check=True):
    result = subprocess.run(['git', '-c', f'safe.directory={repo}', '-C', str(repo), *args],
                            text=True, capture_output=True, timeout=120)
    if check and result.returncode:
        raise RuntimeError(result.stderr.strip() or result.stdout.strip())
    return result


def valid_day(value):
    return isinstance(value, str) and dt.date.fromisoformat(value).isoformat() == value


def integer(value):
    return isinstance(value, int) and not isinstance(value, bool) and value >= 0


def merge_rows(*collections):
    days = {}
    for rows in collections:
        if not isinstance(rows, list):
            raise ValueError('Expected a list of Scholar observations')
        for row in rows:
            if not valid_day(row.get('d')) or not integer(row.get('total')):
                raise ValueError('Invalid saved Scholar observation')
            previous = days.get(row['d'])
            rank = lambda item: (scholar.timestamp(item['observed_at']).timestamp()
                                 if item.get('observed_at') else 0,
                                 item.get('schema_version', 0))
            if previous and rank(previous) == rank(row):
                if any(previous.get(k) != row.get(k) for k in ('total', 'h', 'i10')):
                    raise ValueError('Conflicting observations with the same timestamp')
            if not previous or rank(row) >= rank(previous):
                days[row['d']] = row
    return sorted(days.values(), key=lambda row: row['d'])


def verified(row):
    if row.get('schema_version') != 2 or row.get('user') != scholar.USER:
        raise ValueError('A complete profile observation is required')
    observed = scholar.timestamp(row['observed_at'])
    if observed.astimezone(ZoneInfo(scholar.TIMEZONE)).date().isoformat() != row['d']:
        raise ValueError('Observation day does not match its timestamp')
    if observed > dt.datetime.now(dt.timezone.utc) + dt.timedelta(minutes=5):
        raise ValueError('Future observation timestamp')
    data = scholar.reconcile([dict(row, has_more=False)])
    if data['paper_count'] != row['paper_count'] or data['reconciliation'] != row['reconciliation']:
        raise ValueError('Invalid saved profile reconciliation')
    if not row.get('evidence'):
        raise ValueError('Missing original profile evidence')
    return row


def atomic_text(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + '.tmp')
    temporary.write_text(text, encoding='utf-8')
    temporary.replace(path)


def write_json(path, data):
    atomic_text(path, json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n')


def write_csv(path, rows):
    text = io.StringIO(newline='')
    csv.writer(text).writerows(rows)
    atomic_text(path, text.getvalue())


def history_rows(base, observations):
    cutoff = base['transition_date']
    if not valid_day(cutoff):
        raise ValueError('Invalid transition date')
    result, previous = [], None
    for row in base['daily']:
        day = row['date']
        if not valid_day(day) or day >= cutoff or (previous and day <= previous):
            raise ValueError('Invalid retrospective history ordering')
        if not integer(row['total']) or not integer(row['h']):
            raise ValueError('Invalid retrospective values')
        result.append([day, row['total'], row['h'], 'retrospective'])
        previous = day
    if not result or result[0][1:3] != [0, 0]:
        raise ValueError('History must begin with zero citations and h-index')
    for row in observations:
        if row['d'] >= cutoff and integer(row.get('h')):
            result.append([row['d'], row['total'], row['h'], 'google-scholar-observation'])
    return result


def export_feeds(repo, rows):
    latest = verified(rows[-1])
    pages = []
    for item in latest['evidence']:
        source = (repo / item['path']).resolve()
        if not source.is_relative_to(repo.resolve()):
            raise ValueError('Profile evidence must stay inside the data checkout')
        raw = gzip.decompress(source.read_bytes())
        if hashlib.sha256(raw).hexdigest() != item['sha256']:
            raise ValueError('Profile evidence checksum mismatch')
        pages.append(scholar.parse_profile(raw))
    replayed = scholar.reconcile(pages)
    if any(replayed[k] != latest[k] for k in ('total', 'h', 'i10', 'publications')):
        raise ValueError('Saved profile differs from its original HTML')
    stamp = scholar.timestamp(latest['observed_at']).strftime('%Y%m%dT%H%M%S%fZ')
    profile_path = f"profiles/{latest['d']}/{stamp}.json"
    write_json(repo / profile_path, latest)
    write_json(repo / 'profile.json', latest)
    snapshots = [{k: row[k] for k in ('d', 'total', 'h', 'observed_at') if k in row}
                 for row in rows if integer(row.get('h'))]
    summary = {'schema_version': 1, 'source': 'Google Scholar', 'user': scholar.USER,
               'timezone': scholar.TIMEZONE, 'profile_path': profile_path,
               'latest': {k: latest[k] for k in ('d', 'observed_at', 'total', 'h', 'i10', 'paper_count')},
               'snapshots': snapshots}
    write_json(repo / 'summary.json', summary)
    write_csv(repo / 'papers.csv', [
        ['observed_date', 'scholar_id', 'title', 'citations', 'profile_year', 'scholar_article_url', 'cited_by_url'],
        *[[latest['d'], p['id'], p['title'], p['citations'], p.get('year'), p['detail_url'], p.get('cited_by_url')]
          for p in latest['publications']]])
    by_day = {row['d']: row for row in rows}
    daily = []
    day, end = dt.date.fromisoformat(rows[0]['d']), dt.date.fromisoformat(latest['d'])
    while day <= end:
        key = day.isoformat()
        row = by_day.get(key, {})
        daily.append({'date': key, 'total': row.get('total'), 'h': row.get('h')})
        day += dt.timedelta(days=1)
    write_json(repo / 'daily-observations.json', {'source': 'Google Scholar', 'missing_value': None, 'rows': daily})
    write_csv(repo / 'daily-observations.csv', [['date', 'citations_observed', 'h_index_observed'],
              *[[row['date'], row['total'], row['h']] for row in daily]])
    base_path = repo / 'history-base.json'
    if base_path.is_file():
        write_csv(repo / 'daily-history.csv', [['date', 'citations', 'h_index', 'basis'],
                  *history_rows(json.loads(base_path.read_text()), rows)])
    return summary


def reconcile_remote(repo):
    """Merge two collectors' records by observation time; never force-push."""
    git(repo, 'fetch', 'origin', 'scholar-data')
    remote_rows = json.loads(git(repo, 'show', 'FETCH_HEAD:citations.json').stdout)
    local_rows = json.loads((repo / 'citations.json').read_text())
    rows = merge_rows(local_rows, remote_rows)
    result = git(repo, '-c', 'user.name=scholar-stats-bot', '-c', 'user.email=actions@users.noreply.github.com',
                 'merge', '--no-edit', '--no-commit', 'FETCH_HEAD', check=False)
    conflicts = git(repo, 'diff', '--name-only', '--diff-filter=U').stdout.splitlines()
    derived = set(FILES) - {'profiles/', 'history-base.json'}
    if any(path not in derived for path in conflicts):
        git(repo, 'merge', '--abort', check=False)
        raise RuntimeError('Unexpected data branch conflict; saved observations are preserved')
    if result.returncode and not conflicts:
        raise RuntimeError(result.stderr.strip())
    # Both branches' raw evidence remains in the merge. Regenerate only derived files.
    atomic_text(repo / 'citations.json', json.dumps(rows, ensure_ascii=False, indent=1) + '\n')
    export_feeds(repo, rows)
    return rows


def commit_data(repo):
    paths = [name for name in FILES if (repo / name).exists()]
    git(repo, 'add', '--', *paths)
    merging = git(repo, 'rev-parse', '-q', '--verify', 'MERGE_HEAD', check=False).returncode == 0
    if git(repo, 'diff', '--cached', '--quiet', check=False).returncode or merging:
        git(repo, '-c', 'user.name=scholar-stats-bot', '-c', 'user.email=actions@users.noreply.github.com',
            'commit', '-m', 'Update daily Scholar observations and public feeds')


def sync(repo, *, remote=REMOTE, attempts=3, history_base=None):
    repo = Path(repo).resolve()
    if not (repo / '.git').is_dir():
        repo.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(['git', 'clone', '--single-branch', '--branch', 'scholar-data',
                        remote, str(repo)], check=True, timeout=120)
    if git(repo, 'branch', '--show-current').stdout.strip() != 'scholar-data':
        raise ValueError('Use a dedicated scholar-data checkout')
    if git(repo, 'status', '--porcelain').stdout.strip():
        raise ValueError('Data checkout has unfinished changes; refusing to overwrite them')
    rows = reconcile_remote(repo)
    # Finalize a previous collector's merge before making a new observation.
    commit_data(repo)
    today = dt.datetime.now(ZoneInfo(scholar.TIMEZONE)).date().isoformat()
    current = rows[-1] if rows else {}
    if current.get('d') == today:
        verified(current)
        print(f"Today's verified observation is already saved: {current['total']} citations", flush=True)
    else:
        data, evidence, observed = scholar.fetch_with_retries(attempts=attempts)
        current = scholar.save_observation(repo / 'citations.json', data, evidence, observed)
        rows = json.loads((repo / 'citations.json').read_text())
        print(f"Recorded {current['d']}: {current['total']} citations, h-index {current['h']}", flush=True)
    if history_base:
        base = json.loads(Path(history_base).read_text())
        history_rows(base, rows)
        write_json(repo / 'history-base.json', base)
    summary = export_feeds(repo, rows)
    commit_data(repo)
    for attempt in range(3):
        result = git(repo, 'push', 'origin', 'HEAD:scholar-data', check=False)
        if not result.returncode:
            return summary
        if attempt == 2:
            raise RuntimeError('Could not publish Scholar data: ' + result.stderr.strip())
        rows = reconcile_remote(repo)
        summary = export_feeds(repo, rows)
        commit_data(repo)
    raise AssertionError('Unreachable')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repository', required=True, type=Path)
    parser.add_argument('--remote', default=REMOTE)
    parser.add_argument('--attempts', type=int, default=3)
    parser.add_argument('--history-base', type=Path)
    args = parser.parse_args()
    try:
        summary = sync(args.repository, remote=args.remote, attempts=args.attempts,
                       history_base=args.history_base)
        print(json.dumps(summary['latest'], ensure_ascii=False))
    except Exception as exc:
        print(f'::error::Daily Scholar update failed: {exc}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())

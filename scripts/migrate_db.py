#!/usr/bin/env python3
"""Copy the whole app database from one Postgres to another (e.g. Neon -> Supabase -> AWS).

Usage (from the repo root; URLs are read from the environment or .env, never printed):

    SOURCE_DATABASE_URL=postgresql://...old...  \
    TARGET_DATABASE_URL=postgresql://...new...  \
    python3 scripts/migrate_db.py [--force]

  SOURCE_DATABASE_URL  defaults to DATABASE_URL.
  --force              truncate non-empty tables on the target before copying.

What it does
  1. Creates the schema on the target by running the app's own init functions.
  2. Copies every table in the `public` schema (common columns only), in batches.
  3. Resets serial/identity sequences, then compares row counts table by table.
Pure psycopg2 - works against any Postgres, so the same script moves Supabase -> AWS later.
"""
import os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "api"))

def load_env():
    p = os.path.join(ROOT, ".env")
    if os.path.exists(p):
        for l in open(p):
            l = l.strip()
            if l and not l.startswith("#") and "=" in l:
                k, v = l.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))

def host_of(url):
    try:
        return url.split("@", 1)[1].split("/", 1)[0].split(":")[0]
    except Exception:
        return "?"

def main():
    load_env()
    import psycopg2
    from psycopg2.extras import execute_values
    src_url = os.environ.get("SOURCE_DATABASE_URL") or os.environ.get("DATABASE_URL", "")
    dst_url = os.environ.get("TARGET_DATABASE_URL", "")
    force = "--force" in sys.argv
    if not src_url or not dst_url:
        sys.exit("Set TARGET_DATABASE_URL (and SOURCE_DATABASE_URL, or DATABASE_URL for the old DB).")
    if src_url == dst_url:
        sys.exit("Source and target are the same database.")
    print(f"source: {host_of(src_url)}\ntarget: {host_of(dst_url)}")

    # 1) schema on the target, using the app's own init code
    os.environ["DATABASE_URL"] = dst_url
    os.environ.setdefault("SESSION_SECRET", "migration-only")
    import main as app
    try:
        app._ensure_initialized()
    except Exception as e:
        print("  (init note:", str(e)[:100], ")")

    src = psycopg2.connect(src_url, connect_timeout=15)
    dst = psycopg2.connect(dst_url, connect_timeout=15)
    sc, dc = src.cursor(), dst.cursor()

    def tables(cur):
        cur.execute("select table_name from information_schema.tables "
                    "where table_schema='public' and table_type='BASE TABLE' order by 1")
        return [r[0] for r in cur.fetchall()]
    def cols(cur, t):
        cur.execute("select column_name from information_schema.columns "
                    "where table_schema='public' and table_name=%s order by ordinal_position", (t,))
        return [r[0] for r in cur.fetchall()]

    src_tables, dst_tables = tables(sc), set(tables(dc))
    missing = [t for t in src_tables if t not in dst_tables]
    if missing:
        print("  tables not created on target by init (skipped):", missing)
    todo = [t for t in src_tables if t in dst_tables]

    # refuse to mix with existing data
    for t in todo:
        dc.execute(f'select count(*) from "{t}"'); n = dc.fetchone()[0]
        if n and not force:
            sys.exit(f'Target table "{t}" already has {n} rows. Re-run with --force to truncate before copying.')
    if force:
        for t in todo:
            dc.execute(f'truncate table "{t}" cascade')
        dst.commit()

    # 2) copy
    for t in todo:
        common = [c for c in cols(sc, t) if c in set(cols(dc, t))]
        cl = ", ".join(f'"{c}"' for c in common)
        sc.execute(f'select {cl} from "{t}"')
        total = 0
        while True:
            rows = sc.fetchmany(500)
            if not rows: break
            execute_values(dc, f'insert into "{t}" ({cl}) values %s on conflict do nothing', rows)
            total += len(rows)
        dst.commit()
        print(f"  copied {t}: {total} rows")

    # 3) sequences
    for t in todo:
        for c in cols(dc, t):
            dc.execute("select pg_get_serial_sequence(%s, %s)", (f'public."{t}"', c))
            seq = dc.fetchone()[0]
            if seq:
                dc.execute(f'select coalesce(max("{c}"),0) from "{t}"'); mx = dc.fetchone()[0]
                dc.execute("select setval(%s, %s, %s)", (seq, max(mx, 1), mx > 0))
    dst.commit()

    # verify
    bad = 0
    print("\nrow counts (source -> target):")
    for t in todo:
        sc.execute(f'select count(*) from "{t}"'); a = sc.fetchone()[0]
        dc.execute(f'select count(*) from "{t}"'); b = dc.fetchone()[0]
        flag = "" if a == b else "   <-- MISMATCH"
        bad += a != b
        print(f"  {t:28s} {a:>7} -> {b:<7}{flag}")
    print("\nDONE - all tables match." if not bad else f"\n{bad} table(s) differ - check above.")
    sys.exit(1 if bad else 0)

if __name__ == "__main__":
    main()

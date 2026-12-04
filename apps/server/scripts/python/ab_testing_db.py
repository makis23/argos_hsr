# C:\Users\User\Documents\GeoStatbidPython\ab_testing_db.py
# Argos section-8 MySQL helpers for A/B testing scripts.
# All functions return None / empty on failure — DB errors never crash the caller.

import os
import sys
from datetime import datetime, date
from typing import Optional

try:
    import mysql.connector
    _MYSQL_AVAILABLE = True
except ImportError:
    _MYSQL_AVAILABLE = False
    print("[ab_testing_db] WARNING: mysql-connector-python not installed. Run:")
    print("  pip install mysql-connector-python python-dotenv")

try:
    from dotenv import load_dotenv
    _DOTENV_AVAILABLE = True
except ImportError:
    _DOTENV_AVAILABLE = False


# ── Connection ────────────────────────────────────────────────────────────────

_ARGOS_ENV = r"C:\Users\User\argos_v2\apps\server\.env"

def _load_env():
    if _DOTENV_AVAILABLE and os.path.exists(_ARGOS_ENV):
        load_dotenv(_ARGOS_ENV, override=False)


def get_db_connection():
    """Return a live mysql.connector connection to the Argos database.

    Reads ARGOS_DB_* from the Argos .env (or environment).
    Requires Cloud SQL proxy running on port 3307 (or whatever ARGOS_DB_PORT is set to).
    """
    if not _MYSQL_AVAILABLE:
        raise RuntimeError("mysql-connector-python is not installed.")
    _load_env()
    return mysql.connector.connect(
        host=os.environ.get("ARGOS_DB_HOST", "127.0.0.1"),
        port=int(os.environ.get("ARGOS_DB_PORT", "3307")),
        user=os.environ["ARGOS_DB_USER"],
        password=os.environ["ARGOS_DB_PASSWORD"],
        database=os.environ["ARGOS_DB_NAME"],
        connect_timeout=10,
        autocommit=False,
    )


# ── Lookup helpers ────────────────────────────────────────────────────────────

def get_website_id(conn, client_name: str) -> Optional[int]:
    """Look up website id by partial name match."""
    cursor = conn.cursor()
    cursor.execute("SELECT id FROM websites WHERE name LIKE %s LIMIT 1", (f"%{client_name}%",))
    row = cursor.fetchone()
    cursor.close()
    return int(row[0]) if row else None


def get_user_id_by_email(conn, email: str) -> Optional[int]:
    """Look up Argos user id by email."""
    cursor = conn.cursor()
    cursor.execute("SELECT id FROM user WHERE email = %s LIMIT 1", (email,))
    row = cursor.fetchone()
    cursor.close()
    return int(row[0]) if row else None


# ── ab_tests ──────────────────────────────────────────────────────────────────

def find_or_create_ab_test(
    conn,
    website_id: int,
    name: str,
    test_type: str,          # 'geo' | 'product'
    data_source: str,        # 'ga4' | 'shopify' | 'google_ads' | 'gsc'
    optimization_metric: str,
    start_date,              # date or str
    created_by: int,
    num_groups: int = 2,
    target_lift_pct: float = 10.0,
) -> Optional[int]:
    """Return existing ab_test id for this website+name, or create a new one.

    Status is set to 'launched' because these scripts run against live tests.
    """
    cursor = conn.cursor()
    cursor.execute(
        "SELECT id FROM ab_tests WHERE website_id = %s AND name = %s LIMIT 1",
        (website_id, name),
    )
    row = cursor.fetchone()
    if row:
        cursor.close()
        return int(row[0])

    start_date_str = start_date.isoformat() if hasattr(start_date, "isoformat") else str(start_date)
    cursor.execute(
        """
        INSERT INTO ab_tests
            (website_id, name, test_type, data_source, optimization_metric,
             num_groups, target_lift_pct, status, start_date, launched_at, created_by)
        VALUES (%s, %s, %s, %s, %s, %s, %s, 'launched', %s, NOW(), %s)
        """,
        (website_id, name, test_type, data_source, optimization_metric,
         num_groups, target_lift_pct, start_date_str, created_by),
    )
    new_id = cursor.lastrowid
    conn.commit()
    cursor.close()
    return new_id


def set_launched_snapshot(conn, ab_test_id: int, generation_id: int):
    cursor = conn.cursor()
    cursor.execute(
        "UPDATE ab_tests SET launched_snapshot_id = %s WHERE id = %s",
        (generation_id, ab_test_id),
    )
    conn.commit()
    cursor.close()


# ── ab_test_generations ───────────────────────────────────────────────────────

def insert_generation(
    conn,
    ab_test_id: int,
    analysis_start_date,
    analysis_end_date,
    bootstrap_start_date,
    outlier_exclusion_count: int,
    seed_used: int,
    composite_rmse: float,
    power_est_days: Optional[int] = None,
) -> Optional[int]:
    cursor = conn.cursor()

    def _d(v):
        return v.isoformat() if hasattr(v, "isoformat") else str(v)

    cursor.execute(
        """
        INSERT INTO ab_test_generations
            (ab_test_id, generated_at, analysis_start_date, analysis_end_date,
             bootstrap_start_date, outlier_exclusion_count, seed_used,
             composite_rmse, power_est_days)
        VALUES (%s, NOW(), %s, %s, %s, %s, %s, %s, %s)
        """,
        (ab_test_id, _d(analysis_start_date), _d(analysis_end_date),
         _d(bootstrap_start_date), outlier_exclusion_count, seed_used,
         round(float(composite_rmse), 8), power_est_days),
    )
    new_id = cursor.lastrowid
    conn.commit()
    cursor.close()
    return new_id


# ── ab_test_groups ────────────────────────────────────────────────────────────

def insert_group(
    conn,
    generation_id: int,
    ab_test_id: int,
    group_index: int,       # 0=control, 1=test1, 255=holdout
    group_role: str,        # 'control' | 'test' | 'holdout'
    group_label: str,
    baseline_sessions: float = 0.0,
    baseline_transactions: float = 0.0,
    baseline_revenue: float = 0.0,
) -> Optional[int]:
    cursor = conn.cursor()
    cursor.execute(
        """
        INSERT INTO ab_test_groups
            (generation_id, ab_test_id, group_index, group_role, group_label,
             baseline_sessions, baseline_transactions, baseline_revenue)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (generation_id, ab_test_id, group_index, group_role, group_label,
         round(baseline_sessions, 2), round(baseline_transactions, 2), round(baseline_revenue, 2)),
    )
    new_id = cursor.lastrowid
    conn.commit()
    cursor.close()
    return new_id


# ── ab_test_units ─────────────────────────────────────────────────────────────

def insert_units_batch(
    conn,
    group_id: int,
    generation_id: int,
    units: list,   # list of dicts: {unit_value, baseline_sessions, baseline_transactions, baseline_revenue, is_auto_excluded}
):
    """Batch insert product/region assignments. Commits once at the end."""
    if not units:
        return
    cursor = conn.cursor()
    rows = [
        (
            group_id,
            generation_id,
            u["unit_value"],
            int(u.get("is_auto_excluded", 0)),
            round(float(u.get("baseline_sessions", 0.0)), 2),
            round(float(u.get("baseline_transactions", 0.0)), 2),
            round(float(u.get("baseline_revenue", 0.0)), 2),
        )
        for u in units
    ]
    cursor.executemany(
        """
        INSERT INTO ab_test_units
            (group_id, generation_id, unit_value, is_auto_excluded,
             baseline_sessions, baseline_transactions, baseline_revenue)
        VALUES (%s, %s, %s, %s, %s, %s, %s)
        """,
        rows,
    )
    conn.commit()
    cursor.close()


# ── ab_moe_table ──────────────────────────────────────────────────────────────

def upsert_moe(
    conn,
    generation_id: int,
    horizon_days: int,      # 30 | 60 | 90
    metric: str,            # 'sessions' | 'transactions' | 'revenue'
    moe_pct: float,
):
    cursor = conn.cursor()
    cursor.execute(
        """
        INSERT INTO ab_moe_table (generation_id, horizon_days, metric, moe_pct)
        VALUES (%s, %s, %s, %s)
        ON DUPLICATE KEY UPDATE moe_pct = VALUES(moe_pct)
        """,
        (generation_id, horizon_days, metric, round(float(moe_pct), 4)),
    )
    conn.commit()
    cursor.close()


# ── ab_monitoring_snapshots ───────────────────────────────────────────────────

def upsert_monitoring_snapshot(
    conn,
    ab_test_id: int,
    generation_id: int,
    group_id: int,
    snapshot_date,      # date or str
    sessions: float,
    transactions: float,
    revenue: float,
    units_reporting: int,
    units_total: int,
):
    date_str = snapshot_date.strftime("%Y-%m-%d") if hasattr(snapshot_date, "strftime") else str(snapshot_date)
    cursor = conn.cursor()
    cursor.execute(
        """
        INSERT INTO ab_monitoring_snapshots
            (ab_test_id, generation_id, group_id, snapshot_date,
             sessions, transactions, revenue, units_reporting, units_total)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
        ON DUPLICATE KEY UPDATE
            sessions      = VALUES(sessions),
            transactions  = VALUES(transactions),
            revenue       = VALUES(revenue),
            units_reporting = VALUES(units_reporting),
            units_total   = VALUES(units_total)
        """,
        (ab_test_id, generation_id, group_id, date_str,
         round(float(sessions), 2), round(float(transactions), 2),
         round(float(revenue), 2), units_reporting, units_total),
    )
    conn.commit()
    cursor.close()


def get_launched_generation_and_groups(conn, ab_test_id: int):
    """Return (generation_id, ctrl_group_id, test_group_id) from the launched snapshot."""
    cursor = conn.cursor()
    cursor.execute(
        "SELECT launched_snapshot_id FROM ab_tests WHERE id = %s", (ab_test_id,)
    )
    row = cursor.fetchone()
    if not row or row[0] is None:
        cursor.close()
        return None, None, None
    generation_id = int(row[0])

    cursor.execute(
        "SELECT id, group_role FROM ab_test_groups WHERE generation_id = %s AND group_role IN ('control','test')",
        (generation_id,),
    )
    groups = cursor.fetchall()
    cursor.close()

    ctrl_id = test_id = None
    for gid, role in groups:
        if role == "control":
            ctrl_id = int(gid)
        elif role == "test":
            test_id = int(gid)
    return generation_id, ctrl_id, test_id


# ── ab_test_results ───────────────────────────────────────────────────────────

def upsert_test_result(
    conn,
    ab_test_id: int,
    group_id: int,
    metric: str,
    control_total: float,
    test_total: float,
    lift_pct: float,
    ci_lower_pct: float,
    ci_upper_pct: float,
    status_label: str,
    is_significant: int,
    days_in_test: int,
):
    cursor = conn.cursor()
    cursor.execute(
        """
        INSERT INTO ab_test_results
            (ab_test_id, group_id, metric, control_total, test_total,
             lift_pct, ci_lower_pct, ci_upper_pct, status_label, is_significant, days_in_test)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        ON DUPLICATE KEY UPDATE
            control_total  = VALUES(control_total),
            test_total     = VALUES(test_total),
            lift_pct       = VALUES(lift_pct),
            ci_lower_pct   = VALUES(ci_lower_pct),
            ci_upper_pct   = VALUES(ci_upper_pct),
            status_label   = VALUES(status_label),
            is_significant = VALUES(is_significant),
            days_in_test   = VALUES(days_in_test)
        """,
        (ab_test_id, group_id, metric,
         round(float(control_total), 2), round(float(test_total), 2),
         round(float(lift_pct), 4), round(float(ci_lower_pct), 4),
         round(float(ci_upper_pct), 4), status_label, is_significant, days_in_test),
    )
    conn.commit()
    cursor.close()

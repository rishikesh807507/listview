import logging
from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import sessionmaker, declarative_base
from backend.config import settings

logger = logging.getLogger("ListviewDB")

db_url = settings.DATABASE_URL
if db_url.startswith("postgres://"):
    db_url = db_url.replace("postgres://", "postgresql://", 1)

# SQLite needs check_same_thread=False and a generous busy timeout for concurrent sync/requests
connect_args = {"check_same_thread": False, "timeout": 30} if db_url.startswith("sqlite") else {}

engine = create_engine(
    db_url,
    connect_args=connect_args,
    pool_pre_ping=True,
    echo=False
)

if db_url.startswith("sqlite"):
    @event.listens_for(engine, "connect")
    def _set_sqlite_pragmas(dbapi_connection, connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA journal_mode=WAL;")
        cursor.execute("PRAGMA synchronous=NORMAL;")
        cursor.execute("PRAGMA busy_timeout=15000;")
        cursor.close()

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def ensure_schema_compatibility():
    """
    Ensures legacy SQLite databases match the current nullable column definitions
    (e.g., ipos.price_band_low / price_band_high / lot_size / issue_size / open_date / close_date)
    so syncing newly announced IPOs without full pricing does not fail with NOT NULL errors.
    """
    if not db_url.startswith("sqlite"):
        return

    nullable_ipo_cols = {
        "price_band_low", "price_band_high", "lot_size",
        "issue_size", "open_date", "close_date"
    }

    with engine.begin() as conn:
        table_exists = conn.execute(
            text("SELECT name FROM sqlite_master WHERE type='table' AND name='ipos'")
        ).fetchone()
        if not table_exists:
            return

        cols_info = conn.execute(text("PRAGMA table_info(ipos)")).fetchall()
        needs_rebuild = any(
            row[1] in nullable_ipo_cols and row[3] == 1  # row[3] is notnull flag
            for row in cols_info
        )
        if not needs_rebuild:
            return

        logger.info("[DB] Migrating legacy NOT NULL constraints on ipos table...")
        col_defs = []
        col_names = []
        for cid, name, col_type, notnull, dflt_val, pk in cols_info:
            col_names.append(name)
            parts = [f'"{name}"', col_type or "TEXT"]
            if pk:
                parts.append("PRIMARY KEY")
            elif notnull and name not in nullable_ipo_cols:
                parts.append("NOT NULL")
            if dflt_val is not None:
                parts.append(f"DEFAULT {dflt_val}")
            col_defs.append(" ".join(parts))

        cols_csv = ", ".join(f'"{c}"' for c in col_names)
        conn.execute(text("PRAGMA foreign_keys=OFF;"))
        conn.execute(text(f"CREATE TABLE ipos_new ({', '.join(col_defs)});"))
        conn.execute(text(f"INSERT INTO ipos_new ({cols_csv}) SELECT {cols_csv} FROM ipos;"))
        conn.execute(text("DROP TABLE ipos;"))
        conn.execute(text("ALTER TABLE ipos_new RENAME TO ipos;"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_ipos_company_name ON ipos (company_name);"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_ipos_symbol ON ipos (symbol);"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_ipos_status ON ipos (status);"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_ipos_is_demo ON ipos (is_demo);"))
        conn.execute(text("PRAGMA foreign_keys=ON;"))
        logger.info("[DB] Successfully migrated ipos table schema.")


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

"""Connection settings shared by the listing importer and web server."""
import os
from pathlib import Path

import psycopg


def connect():
    return psycopg.connect(
        host=os.environ.get("PGHOST", "postgres"),
        dbname="spitogatos",
        user=os.environ["PGUSER"],
        password=Path(os.environ["PGPASSWORD_FILE"]).read_text().strip(),
        connect_timeout=5,
    )

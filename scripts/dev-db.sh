#!/usr/bin/env bash
# Starts/stops the project-local MySQL 8 instance used by the mcq-api backend.
#
#   ./scripts/dev-db.sh start|stop|status
#
# The instance is deliberately NOT the system MySQL80 service: it owns
# .mysql/data, listens on 3307, and dies with the machine, so it can never
# collide with a MySQL install you already run on 3306.
set -u

ROOT=$(cd "$(dirname "$0")/.." && pwd)
MYSQL_HOME="${MYSQL_HOME:-/c/Program Files/MySQL/MySQL Server 8.4}"
MYSQLD="$MYSQL_HOME/bin/mysqld.exe"
MYSQLADMIN="$MYSQL_HOME/bin/mysqladmin.exe"
CONFIG="$ROOT/.mysql/my.ini"
PORT=3307

usage() { echo "usage: $0 start|stop|status"; exit 2; }
[ $# -eq 1 ] || usage

# A real TCP dial: Windows netstat reports the state column unreliably here.
running() { (exec 3<>/dev/tcp/127.0.0.1/$PORT) 2>/dev/null && exec 3<&- && return 0 || return 1; }

# NB: this sandbox's netstat does not list server-side listening sockets, so
# stop asks the server itself to shut down instead of hunting for a PID.
shutdown_cmd() { "$MYSQLADMIN" --defaults-file="$(cygpath -w "$CONFIG" 2>/dev/null || echo "$CONFIG")" -uroot shutdown 2>/dev/null; }

case "$1" in
  start)
    if running; then echo "MySQL already listening on $PORT"; exit 0; fi
    [ -x "$MYSQLD" ] || { echo "mysqld not found at $MYSQLD (set MYSQL_HOME)"; exit 1; }
    [ -f "$CONFIG" ] || { echo "missing $CONFIG"; exit 1; }
    "$MYSQLD" --defaults-file="$(cygpath -w "$CONFIG" 2>/dev/null || echo "$CONFIG")" > /dev/null 2>&1 &
    for _ in $(seq 1 30); do
      if running; then echo "MySQL ready on $PORT"; exit 0; fi
      sleep 1
    done
    echo "MySQL did not come up; see .mysql/error.log"; exit 1
    ;;
  stop)
    if ! running; then echo "MySQL is not listening on $PORT"; exit 0; fi
    shutdown_cmd
    for _ in $(seq 1 20); do
      if ! running; then echo "MySQL stopped"; exit 0; fi
      sleep 1
    done
    echo "MySQL is still listening on $PORT"; exit 1
    ;;
  status)
    if running; then echo "MySQL listening on $PORT"; else echo "MySQL not listening on $PORT"; fi
    ;;
  *) usage ;;
esac

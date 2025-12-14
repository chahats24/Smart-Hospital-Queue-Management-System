from flask import Flask, render_template, request, jsonify
import sqlite3, threading, time, heapq

app = Flask(__name__)

DB = "patients.db"
LOCK = threading.Lock()
WORKER_THREAD = None
WORKER_RUNNING = False

# -------------------------
# DATABASE SETUP
# -------------------------
def init_db():
    conn = sqlite3.connect(DB)
    c = conn.cursor()
    c.execute('''CREATE TABLE IF NOT EXISTS patients (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT,
        arrival_time INTEGER,
        burst_time INTEGER,
        remaining_time INTEGER,
        priority INTEGER,
        status TEXT DEFAULT 'waiting',
        added_at REAL DEFAULT (strftime('%s','now'))
    )''')
    conn.commit()
    conn.close()

def query_db(query, params=(), fetch=False):
    conn = sqlite3.connect(DB)
    c = conn.cursor()
    c.execute(query, params)
    if fetch:
        result = c.fetchall()
        conn.close()
        return result
    conn.commit()
    conn.close()

# -------------------------
# CORE FUNCTIONS
# -------------------------
def add_patient(name, burst_time, priority, arrival_time):
    query_db('''INSERT INTO patients (name, arrival_time, burst_time, remaining_time, priority, status)
                VALUES (?, ?, ?, ?, ?, 'waiting')''',
             (name, arrival_time, burst_time, burst_time, priority))

def get_all_patients():
    rows = query_db('SELECT * FROM patients', fetch=True)
    return [
        dict(id=r[0], name=r[1], arrival_time=r[2], burst_time=r[3],
             remaining_time=r[4], priority=r[5], status=r[6]) for r in rows
    ]

def get_waiting_heap():
    # Only waiting or paused patients
    rows = query_db('SELECT id, name, remaining_time, priority, added_at FROM patients WHERE status IN ("waiting","paused") ORDER BY added_at', fetch=True)
    heap = []
    for r in rows:
        pid, name, remaining_time, priority, added_at = r
        heapq.heappush(heap, (priority, added_at, pid, name, remaining_time))
    return heap

def update_status(pid, status):
    query_db('UPDATE patients SET status=? WHERE id=?', (status, pid))

def decrease_remaining(pid):
    rows = query_db('SELECT remaining_time FROM patients WHERE id=?', (pid,), fetch=True)
    if not rows: return
    remaining = rows[0][0] - 1
    if remaining <= 0:
        query_db('UPDATE patients SET remaining_time=0, status="completed" WHERE id=?', (pid,))
    else:
        query_db('UPDATE patients SET remaining_time=?, status="treating" WHERE id=?', (remaining, pid))

def get_treating():
    rows = query_db('SELECT id, name, remaining_time, priority FROM patients WHERE status="treating" LIMIT 1', fetch=True)
    if rows:
        r = rows[0]
        return dict(id=r[0], name=r[1], remaining_time=r[2], priority=r[3])

# -------------------------
# BACKGROUND WORKER
# -------------------------
def worker_loop():
    global WORKER_RUNNING
    WORKER_RUNNING = True
    try:
        while WORKER_RUNNING:
            with LOCK:
                treating = get_treating()
                heap = get_waiting_heap()
                next_waiting = None if not heap else dict(
                    priority=heap[0][0], added_at=heap[0][1],
                    pid=heap[0][2], name=heap[0][3], remaining_time=heap[0][4]
                )

                # Start treatment if none is treating
                if not treating and next_waiting:
                    update_status(next_waiting["pid"], "treating")
                    treating = get_treating()

                # Preempt if new patient has higher priority
                if treating and next_waiting and next_waiting["priority"] < treating["priority"]:
                    update_status(treating["id"], "paused")
                    update_status(next_waiting["pid"], "treating")
                    treating = get_treating()

                if treating:
                    decrease_remaining(treating["id"])
            time.sleep(1)  # 1 second = 1 minute
    finally:
        WORKER_RUNNING = False

# -------------------------
# ROUTES
# -------------------------
@app.route('/')
def home():
    return render_template('index.html')

@app.route('/api/patients')
def api_patients():
    return jsonify({"patients": get_all_patients()})

@app.route('/api/add', methods=['POST'])
def api_add():
    data = request.json
    add_patient(data["name"], int(data["burst_time"]), int(data["priority"]), int(data["arrival_time"]))
    return jsonify({"ok": True})

@app.route('/api/start', methods=['POST'])
def api_start():
    global WORKER_THREAD, WORKER_RUNNING
    if WORKER_RUNNING:
        return jsonify({"ok": False, "error": "Already running"})
    WORKER_THREAD = threading.Thread(target=worker_loop, daemon=True)
    WORKER_THREAD.start()
    return jsonify({"ok": True})

@app.route('/api/stop', methods=['POST'])
def api_stop():
    global WORKER_RUNNING
    WORKER_RUNNING = False
    return jsonify({"ok": True})

@app.route('/api/status')
def api_status():
    return jsonify({
        "patients": get_all_patients(),
        "treating": get_treating(),
        "running": WORKER_RUNNING
    })

@app.route('/api/reset', methods=['POST'])
def api_reset():
    conn = sqlite3.connect(DB)
    c = conn.cursor()
    # Delete all patients
    c.execute('DELETE FROM patients')
    # Reset AUTOINCREMENT counter (so IDs start from 1 again)
    c.execute('DELETE FROM sqlite_sequence WHERE name="patients"')
    conn.commit()
    conn.close()
    return jsonify({"ok": True})



if __name__ == '__main__':
    init_db()
    app.run(debug=True)

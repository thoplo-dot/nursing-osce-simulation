from flask import Flask, render_template, request, jsonify, session, redirect, url_for
import json
import os
import uuid
import copy
from datetime import datetime

app = Flask(__name__)
app.secret_key = os.environ.get('SECRET_KEY', 'osce-nursing-sim-secret-2024')

DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data')
os.makedirs(DATA_DIR, exist_ok=True)


def load_scenarios():
    path = os.path.join(DATA_DIR, 'scenarios.json')
    with open(path, 'r', encoding='utf-8') as f:
        return json.load(f)


def load_scores():
    path = os.path.join(DATA_DIR, 'scores.json')
    if not os.path.exists(path):
        return []
    with open(path, 'r', encoding='utf-8') as f:
        return json.load(f)


def save_scores(scores):
    path = os.path.join(DATA_DIR, 'scores.json')
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(scores, f, indent=2)


def strip_answers(scenario):
    """Remove server-only answer fields before sending to client."""
    sc = copy.deepcopy(scenario)
    for step in sc.get('steps', []):
        for key in ['correct_answer', 'correct_value', 'tolerance',
                    'gauge_validation', 'cpr_validation']:
            step.pop(key, None)
    return sc


def get_scenario_by_id(scenario_id):
    data = load_scenarios()
    return next((s for s in data['scenarios'] if s['id'] == scenario_id), None)


def validate_step(step, student_answer):
    """Validate a single step answer. Returns result dict."""
    step_type = step.get('type')
    points = step.get('points', 10)

    if step_type == 'single_select':
        correct = step.get('correct_answer')
        is_correct = student_answer == correct
        return {
            'correct': is_correct,
            'points_earned': points if is_correct else 0,
            'explanation': step.get('explanation', ''),
            'correct_answer_display': step['options'][correct] if isinstance(correct, int) and correct < len(step.get('options', [])) else str(correct),
            'student_answer_display': step['options'][student_answer] if isinstance(student_answer, int) and student_answer < len(step.get('options', [])) else str(student_answer)
        }

    elif step_type == 'multi_select':
        correct_set = set(step.get('correct_answer', []))
        student_set = set(student_answer) if isinstance(student_answer, list) else set()
        if step.get('partial_credit', False):
            correct_hits = len(correct_set & student_set)
            wrong_hits = len(student_set - correct_set)
            ratio = max(0, correct_hits - wrong_hits) / max(1, len(correct_set))
            points_earned = round(points * ratio)
        else:
            points_earned = points if student_set == correct_set else 0
        opts = step.get('options', [])
        return {
            'correct': student_set == correct_set,
            'points_earned': points_earned,
            'explanation': step.get('explanation', ''),
            'correct_answer_display': ', '.join(opts[i] for i in sorted(correct_set) if i < len(opts)),
            'student_answer_display': ', '.join(opts[i] for i in sorted(student_set) if i < len(opts))
        }

    elif step_type == 'input':
        correct_val = step.get('correct_value')
        tolerance = step.get('tolerance', 0)
        try:
            diff = abs(float(str(student_answer).strip()) - float(str(correct_val).strip()))
            is_correct = diff <= tolerance
        except (ValueError, TypeError):
            is_correct = str(student_answer).strip().lower() == str(correct_val).strip().lower()
        return {
            'correct': is_correct,
            'points_earned': points if is_correct else 0,
            'explanation': step.get('explanation', ''),
            'correct_answer_display': f"{correct_val} {step.get('unit', '')}".strip(),
            'student_answer_display': f"{student_answer} {step.get('unit', '')}".strip()
        }

    elif step_type == 'bp_gauge':
        validation = step.get('gauge_validation', {})
        correct_val = validation.get('correct_answer', 0)
        tolerance = validation.get('tolerance_mmhg', 4)
        try:
            is_correct = abs(float(str(student_answer)) - correct_val) <= tolerance
        except (ValueError, TypeError):
            is_correct = False
        return {
            'correct': is_correct,
            'points_earned': points if is_correct else 0,
            'explanation': step.get('explanation', ''),
            'correct_answer_display': f"{correct_val} mmHg",
            'student_answer_display': f"{student_answer} mmHg"
        }

    elif step_type == 'cpr_compression':
        validation = step.get('cpr_validation', {})
        min_comp = validation.get('min_compressions', 27)
        max_comp = validation.get('max_compressions', 36)
        min_bpm = validation.get('min_rate_per_min', 100)
        max_bpm = validation.get('max_rate_per_min', 120)
        if isinstance(student_answer, dict):
            count = student_answer.get('count', 0)
            avg_bpm = student_answer.get('avg_bpm', 0)
            count_ok = min_comp <= count <= max_comp
            rate_ok = min_bpm <= avg_bpm <= max_bpm
            if count_ok and rate_ok:
                points_earned, is_correct = points, True
            elif count_ok or rate_ok:
                points_earned, is_correct = round(points * 0.5), False
            else:
                points_earned, is_correct = 0, False
        else:
            points_earned, is_correct = 0, False
        return {
            'correct': is_correct,
            'points_earned': points_earned,
            'explanation': step.get('explanation', ''),
            'correct_answer_display': f"{min_comp}–{max_comp} compressions at {min_bpm}–{max_bpm} BPM",
            'student_answer_display': f"{student_answer.get('count', 0)} compressions at ~{student_answer.get('avg_bpm', 0):.0f} BPM" if isinstance(student_answer, dict) else str(student_answer)
        }

    return {'correct': False, 'points_earned': 0, 'explanation': step.get('explanation', ''),
            'correct_answer_display': 'N/A', 'student_answer_display': str(student_answer)}


# ─── Routes ────────────────────────────────────────────────────────────────────

@app.route('/')
def index():
    if 'student_name' in session:
        return redirect(url_for('dashboard'))
    return render_template('index.html')


@app.route('/login', methods=['POST'])
def login():
    name = request.form.get('student_name', '').strip()
    sid = request.form.get('student_id', '').strip().upper()
    if not name:
        return redirect(url_for('index'))
    session['student_name'] = name
    session['student_id'] = sid or str(uuid.uuid4())[:8].upper()
    return redirect(url_for('dashboard'))


@app.route('/logout')
def logout():
    session.clear()
    return redirect(url_for('index'))


@app.route('/dashboard')
def dashboard():
    if 'student_name' not in session:
        return redirect(url_for('index'))
    data = load_scenarios()
    scores = load_scores()
    student_id = session.get('student_id')
    best_scores = {}
    for score in scores:
        if score.get('student_id') == student_id:
            sid = score['scenario_id']
            if sid not in best_scores or score['percentage'] > best_scores[sid]['percentage']:
                best_scores[sid] = score
    return render_template('dashboard.html',
                           scenarios=data['scenarios'],
                           best_scores=best_scores,
                           student_name=session['student_name'],
                           student_id=student_id)


@app.route('/scenario/<scenario_id>')
def scenario_view(scenario_id):
    if 'student_name' not in session:
        return redirect(url_for('index'))
    scenario = get_scenario_by_id(scenario_id)
    if not scenario:
        return redirect(url_for('dashboard'))
    scenario_client = strip_answers(scenario)
    return render_template('scenario.html',
                           scenario=scenario_client,
                           student_name=session['student_name'],
                           student_id=session.get('student_id', ''))


@app.route('/results')
def results_view():
    if 'student_name' not in session:
        return redirect(url_for('index'))
    return render_template('results.html', student_name=session['student_name'])


@app.route('/api/validate-attempt', methods=['POST'])
def validate_attempt():
    data = request.json or {}
    scenario_id = data.get('scenario_id')
    student_answers = data.get('answers', [])
    scenario = get_scenario_by_id(scenario_id)
    if not scenario:
        return jsonify({'error': 'Scenario not found'}), 404

    total_score = 0
    max_score = sum(step.get('points', 10) for step in scenario['steps'])
    step_results = []

    for ans_data in student_answers:
        idx = ans_data.get('step_index', 0)
        if idx >= len(scenario['steps']):
            continue
        step = scenario['steps'][idx]
        result = validate_step(step, ans_data.get('answer'))
        result['step_index'] = idx
        result['step_title'] = step.get('title', f'Step {idx + 1}')
        result['max_points'] = step.get('points', 10)
        step_results.append(result)
        total_score += result.get('points_earned', 0)

    percentage = round((total_score / max_score * 100) if max_score > 0 else 0, 1)
    passed = percentage >= scenario.get('pass_mark', 70)

    entry = {
        'id': str(uuid.uuid4()),
        'student_name': session.get('student_name', 'Unknown'),
        'student_id': session.get('student_id', 'unknown'),
        'scenario_id': scenario_id,
        'scenario_title': scenario.get('title', ''),
        'score': total_score,
        'max_score': max_score,
        'percentage': percentage,
        'time_taken': data.get('time_taken', 0),
        'step_results': step_results,
        'passed': passed,
        'timestamp': datetime.now().isoformat()
    }
    scores = load_scores()
    scores.append(entry)
    save_scores(scores)
    return jsonify({'success': True, 'result': entry})


@app.route('/api/scenarios')
def api_scenarios():
    return jsonify(load_scenarios())


@app.route('/api/leaderboard')
def leaderboard():
    scores = load_scores()
    best = {}
    for s in scores:
        key = f"{s['student_id']}_{s['scenario_id']}"
        if key not in best or s['percentage'] > best[key]['percentage']:
            best[key] = s
    top = sorted(best.values(), key=lambda x: x['percentage'], reverse=True)[:20]
    return jsonify(top)


if __name__ == '__main__':
    import os
    port = int(os.environ.get('PORT', 5000))
    debug = os.environ.get('FLASK_ENV') != 'production'
    print("\n" + "=" * 52)
    print("  NurseSim OSCE – Nursing Simulation System")
    print("=" * 52)
    print(f"  Open http://localhost:{port} in your browser")
    print("=" * 52 + "\n")
    app.run(debug=debug, host='0.0.0.0', port=port)

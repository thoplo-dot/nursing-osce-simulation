/* ── NurseSim OSCE Simulation Engine ──────────────────────────────────────── */
/* global SCENARIO, STUDENT_ID, STUDENT_NAME */

const SimEngine = (() => {
  let currentStep = 0;
  let totalScore = 0;
  let maxScore = 0;
  let stepAnswers = [];      // collected answers per step
  let stepResults = [];      // server responses per step
  let timerInterval = null;
  let timeLeft = 0;
  let startTime = null;
  let cprInterval = null;
  let cprClickTimes = [];
  let cprTimeLeft = 0;
  let cprTimerInterval = null;
  let metronomeInterval = null;

  // ── DOM helpers ────────────────────────────────────────────────────────────
  const $ = id => document.getElementById(id);
  function show(el) { if (el) el.classList.remove('hidden'); }
  function hide(el) { if (el) el.classList.add('hidden'); }

  // ── Init ───────────────────────────────────────────────────────────────────
  function init() {
    maxScore = SCENARIO.steps.reduce((s, st) => s + (st.points || 10), 0);
    $('maxScore').textContent = maxScore;
    timeLeft = SCENARIO.time_limit || 600;
    startTime = Date.now();
    buildStepDots();
    startTimer();
    renderStep(0);
    startSidebarECG();
  }

  // ── Timer ──────────────────────────────────────────────────────────────────
  function startTimer() {
    const total = SCENARIO.time_limit || 600;
    const circle = $('timerCircle');
    const circumference = 163.4;
    renderTimer(timeLeft);
    timerInterval = setInterval(() => {
      timeLeft--;
      renderTimer(timeLeft);
      const frac = timeLeft / total;
      circle.style.strokeDashoffset = circumference * (1 - frac);
      if (timeLeft <= 30) { circle.classList.add('danger'); circle.classList.remove('warn'); }
      else if (timeLeft <= 60) { circle.classList.add('warn'); }
      if (timeLeft <= 0) { clearInterval(timerInterval); finish(); }
    }, 1000);
  }

  function renderTimer(s) {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    $('timerDisplay').textContent = `${m}:${String(sec).padStart(2, '0')}`;
  }

  // ── Step dots ──────────────────────────────────────────────────────────────
  function buildStepDots() {
    const container = $('stepDots');
    container.innerHTML = '';
    SCENARIO.steps.forEach((_, i) => {
      const dot = document.createElement('div');
      dot.className = 'step-dot' + (i === 0 ? ' active' : '');
      dot.textContent = i + 1;
      dot.id = `dot-${i}`;
      container.appendChild(dot);
    });
  }

  function updateDot(index, state) {
    const dot = $(`dot-${index}`);
    if (!dot) return;
    dot.className = `step-dot ${state}`;
    dot.textContent = state === 'correct' ? '✓' : state === 'incorrect' ? '✗' : index + 1;
  }

  // ── Render step ────────────────────────────────────────────────────────────
  function renderStep(index) {
    currentStep = index;
    const step = SCENARIO.steps[index];
    const total = SCENARIO.steps.length;

    $('stepLabel').textContent = `Step ${index + 1} of ${total}`;
    $(`dot-${index}`) && ($(`dot-${index}`).className = 'step-dot active');

    // Hide feedback and nav buttons
    const fb = $('feedbackArea');
    fb.className = 'feedback-area hidden';
    fb.innerHTML = '';
    show($('submitBtn'));
    hide($('nextBtn'));
    hide($('finishBtn'));

    // Build step HTML
    let html = `
      <div class="step-num">Step ${index + 1} / ${total}</div>
      <div class="step-title-text">${step.title || ''}</div>`;

    if (step.context) {
      html += `<div class="step-context">📌 ${step.context}</div>`;
    }
    html += `<div class="step-prompt">${step.prompt}</div>`;

    switch (step.type) {
      case 'single_select': html += renderSingleSelect(step); break;
      case 'multi_select':  html += renderMultiSelect(step);  break;
      case 'input':         html += renderInput(step);        break;
      case 'bp_gauge':      html += renderBPGauge(step);      break;
      case 'cpr_compression': html += renderCPRGame(step);    break;
      default: html += `<p style="color:#999">Unknown step type: ${step.type}</p>`;
    }

    $('stepContent').innerHTML = html;
    attachOptionListeners();

    // Auto-start CPR game
    if (step.type === 'cpr_compression') startCPRGame(step);
  }

  // ── Single select ──────────────────────────────────────────────────────────
  function renderSingleSelect(step) {
    let html = '<div class="options-list" id="optionsList">';
    (step.options || []).forEach((opt, i) => {
      html += `
        <div class="option-item" data-index="${i}" onclick="SimEngine.selectOption(${i})">
          <div class="option-indicator" id="ind-${i}"></div>
          <div class="option-text">${opt}</div>
        </div>`;
    });
    return html + '</div>';
  }

  // ── Multi select ───────────────────────────────────────────────────────────
  function renderMultiSelect(step) {
    let html = '<div class="options-list multi" id="optionsList">';
    (step.options || []).forEach((opt, i) => {
      html += `
        <div class="option-item" data-index="${i}" onclick="SimEngine.toggleOption(${i})">
          <div class="option-indicator" id="ind-${i}"></div>
          <div class="option-text">${opt}</div>
        </div>`;
    });
    return html + '</div><p style="font-size:.8rem;color:#666;margin-top:.5rem">Select all that apply, then click Submit.</p>';
  }

  // ── Input ──────────────────────────────────────────────────────────────────
  function renderInput(step) {
    return `
      <div class="input-wrap">
        <input type="${step.input_type || 'text'}" id="inputAnswer"
               placeholder="${step.placeholder || ''}"
               min="0" max="999" step="1"
               onkeydown="if(event.key==='Enter') SimEngine.submitStep()">
        ${step.unit ? `<span class="input-unit">${step.unit}</span>` : ''}
      </div>`;
  }

  // ── BP Gauge ───────────────────────────────────────────────────────────────
  function renderBPGauge(step) {
    const cfg = step.gauge_display || {};
    const needle_mmhg = cfg.needle_position_mmhg || 120;
    const minVal = cfg.range_min || 0;
    const maxVal = cfg.range_max || 300;

    // Convert mmHg to angle: gauge spans 210° (from 210° to 60°, i.e. -210° to -60° from top)
    // We map: minVal -> -210°+90° = -120° from right, maxVal -> 60°-90°=-30° from right
    // Simpler: gauge arc from 215° to -35° (250° sweep). Let's use: 0=215°, max=-35°
    const startAngle = 215; // degrees, clockwise from right
    const sweepAngle = 250; // total sweep
    const fraction = (needle_mmhg - minVal) / (maxVal - minVal);
    const angle = startAngle - fraction * sweepAngle; // going counter-clockwise

    const cx = 110, cy = 110, r = 90;
    const rad = angle * Math.PI / 180;
    const nx = cx + r * Math.cos(rad);
    const ny = cy + r * Math.sin(rad);

    // Generate tick marks
    let ticks = '';
    for (let v = 0; v <= maxVal; v += 10) {
      const fr = (v - minVal) / (maxVal - minVal);
      const a = (startAngle - fr * sweepAngle) * Math.PI / 180;
      const isMain = v % 50 === 0;
      const r1 = isMain ? 68 : 75;
      const r2 = 85;
      const x1 = cx + r1 * Math.cos(a), y1 = cy + r1 * Math.sin(a);
      const x2 = cx + r2 * Math.cos(a), y2 = cy + r2 * Math.sin(a);
      ticks += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"
        stroke="${isMain ? '#333' : '#999'}" stroke-width="${isMain ? 2 : 1}"/>`;
      if (isMain) {
        const rl = 58;
        const xl = cx + rl * Math.cos(a), yl = cy + rl * Math.sin(a);
        ticks += `<text x="${xl.toFixed(1)}" y="${yl.toFixed(1)}" text-anchor="middle" dominant-baseline="middle"
          font-size="9" fill="#333">${v}</text>`;
      }
    }

    return `
      <div class="bp-gauge-wrap">
        <div class="gauge-svg-container">
          <svg width="220" height="220" viewBox="0 0 220 220" style="background:#f8fafc;border-radius:50%;border:2px solid #ddd">
            <!-- Outer ring -->
            <circle cx="${cx}" cy="${cy}" r="105" fill="none" stroke="#e0e0e0" stroke-width="2"/>
            <!-- Gauge arc (coloured zones) -->
            <path d="${describeArc(cx, cy, 88, startAngle, startAngle - sweepAngle * 0.5)}" fill="none" stroke="#27ae60" stroke-width="8" stroke-linecap="round"/>
            <path d="${describeArc(cx, cy, 88, startAngle - sweepAngle * 0.5, startAngle - sweepAngle * 0.7)}" fill="none" stroke="#f39c12" stroke-width="8" stroke-linecap="round"/>
            <path d="${describeArc(cx, cy, 88, startAngle - sweepAngle * 0.7, startAngle - sweepAngle)}" fill="none" stroke="#e74c3c" stroke-width="8" stroke-linecap="round"/>
            <!-- Tick marks and labels -->
            ${ticks}
            <!-- Needle -->
            <line x1="${cx}" y1="${cy}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}"
              stroke="#c0392b" stroke-width="3" stroke-linecap="round"/>
            <circle cx="${cx}" cy="${cy}" r="8" fill="#555"/>
            <circle cx="${cx}" cy="${cy}" r="4" fill="#c0392b"/>
            <!-- Label -->
            <text x="${cx}" y="${cy + 30}" text-anchor="middle" font-size="10" fill="#666">mmHg</text>
            <text x="${cx}" y="${cy + 44}" text-anchor="middle" font-size="8" fill="#999">Sphygmomanometer</text>
          </svg>
        </div>
        <div class="gauge-input-wrap">
          <label>Enter the systolic reading (mmHg):</label>
          <div class="input-wrap">
            <input type="number" id="inputAnswer" placeholder="e.g. 120" min="0" max="300" step="2"
                   style="width:120px" onkeydown="if(event.key==='Enter') SimEngine.submitStep()">
            <span class="input-unit">mmHg</span>
          </div>
          <p style="font-size:.8rem;color:#666;margin-top:.3rem">
            Read the gauge carefully. Enter the value the needle points to.
          </p>
        </div>
      </div>`;
  }

  function describeArc(cx, cy, r, startDeg, endDeg) {
    const s = startDeg * Math.PI / 180;
    const e = endDeg * Math.PI / 180;
    const x1 = cx + r * Math.cos(s), y1 = cy + r * Math.sin(s);
    const x2 = cx + r * Math.cos(e), y2 = cy + r * Math.sin(e);
    const large = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
    const sweep = endDeg < startDeg ? 0 : 1;
    return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} ${sweep} ${x2.toFixed(2)} ${y2.toFixed(2)}`;
  }

  // ── CPR Game ───────────────────────────────────────────────────────────────
  function renderCPRGame(step) {
    const cfg = step.cpr_display || {};
    return `
      <div class="cpr-game">
        <div class="cpr-patient">🧍</div>
        <div style="text-align:center;font-size:.85rem;color:#555;max-width:300px">
          Click <strong>COMPRESS</strong> at the correct rate.<br>
          Target: <strong>${cfg.display_rate_min || 100}–${cfg.display_rate_max || 120} /min</strong>
        </div>
        <div class="cpr-timer-text">Time: <span id="cprTimer">${cfg.time_window_seconds || 18}</span>s</div>
        <div style="display:flex;align-items:center;gap:.5rem">
          <span class="metronome-dot" id="metroDot"></span>
          <span style="font-size:.75rem;color:#666">Metronome guide (110 BPM)</span>
        </div>
        <button class="cpr-btn" id="cprBtn" onclick="SimEngine.cprClick()">
          <span class="cpr-icon">💗</span>
          <span class="cpr-text">COMPRESS</span>
        </button>
        <div class="cpr-stats">
          <div class="cpr-stat">
            <div class="cpr-stat-val" id="cprCount">0</div>
            <div class="cpr-stat-label">Compressions</div>
          </div>
          <div class="cpr-stat">
            <div class="cpr-stat-val" id="cprBPM">–</div>
            <div class="cpr-stat-label">Rate (BPM)</div>
          </div>
        </div>
        <div class="cpr-rate-indicator">
          <div class="cpr-rate-bar-track">
            <div class="cpr-rate-bar" id="cprRateBar" style="width:0%"></div>
          </div>
          <div class="cpr-rate-label">
            <span>Too slow (&lt;100)</span><span>100–120 ✓</span><span>Too fast (&gt;120)</span>
          </div>
        </div>
      </div>`;
  }

  function startCPRGame(step) {
    const cfg = step.cpr_display || {};
    cprClickTimes = [];
    cprTimeLeft = cfg.time_window_seconds || 18;
    hide($('submitBtn'));

    // Metronome at 110 BPM
    const metroInterval = (60 / 110) * 1000;
    metronomeInterval = setInterval(() => {
      const dot = $('metroDot');
      if (dot) {
        dot.classList.add('beat');
        setTimeout(() => dot && dot.classList.remove('beat'), 80);
      }
    }, metroInterval);

    // Countdown
    cprTimerInterval = setInterval(() => {
      cprTimeLeft--;
      const el = $('cprTimer');
      if (el) el.textContent = cprTimeLeft;
      if (cprTimeLeft <= 0) {
        clearInterval(cprTimerInterval);
        clearInterval(metronomeInterval);
        endCPRGame();
      }
    }, 1000);
  }

  function cprClick() {
    const now = Date.now();
    cprClickTimes.push(now);
    const count = cprClickTimes.length;
    $('cprCount').textContent = count;

    // Calculate BPM from last 5 clicks
    if (count >= 2) {
      const recent = cprClickTimes.slice(-6);
      const avgInterval = (recent[recent.length - 1] - recent[0]) / (recent.length - 1);
      const bpm = Math.round(60000 / avgInterval);
      $('cprBPM').textContent = bpm;

      // Rate bar: 0-80=bad, 80-100=low, 100-120=good, 120-160=high
      const bar = $('cprRateBar');
      if (bar) {
        const pct = Math.min(100, (bpm / 160) * 100);
        bar.style.width = pct + '%';
        if (bpm >= 100 && bpm <= 120) bar.style.background = '#27ae60';
        else if (bpm >= 80 && bpm < 100) bar.style.background = '#f39c12';
        else bar.style.background = '#e74c3c';
      }
    }

    // Pulse animation on button
    const btn = $('cprBtn');
    if (btn) {
      btn.style.transform = 'scale(0.94)';
      setTimeout(() => { if (btn) btn.style.transform = ''; }, 80);
    }
  }

  function endCPRGame() {
    // Disable CPR button
    const btn = $('cprBtn');
    if (btn) { btn.disabled = true; btn.style.opacity = '.5'; }

    // Calculate result
    const count = cprClickTimes.length;
    let avgBpm = 0;
    if (count >= 2) {
      const elapsed = cprClickTimes[count - 1] - cprClickTimes[0];
      avgBpm = Math.round((count - 1) / elapsed * 60000);
    }
    // Auto-submit with CPR data
    submitCPRAnswer({ count, avg_bpm: avgBpm });
  }

  function submitCPRAnswer(data) {
    stepAnswers[currentStep] = data;
    submitAnswerToServer(data);
  }

  // ── Option selection (single) ──────────────────────────────────────────────
  function selectOption(index) {
    const step = SCENARIO.steps[currentStep];
    if (step.type !== 'single_select') return;
    document.querySelectorAll('#optionsList .option-item').forEach((el, i) => {
      el.classList.toggle('selected', i === index);
    });
    stepAnswers[currentStep] = index;
  }

  // ── Option selection (multi) ───────────────────────────────────────────────
  function toggleOption(index) {
    const step = SCENARIO.steps[currentStep];
    if (step.type !== 'multi_select') return;
    const selected = stepAnswers[currentStep] || [];
    const idx = selected.indexOf(index);
    if (idx === -1) selected.push(index);
    else selected.splice(idx, 1);
    stepAnswers[currentStep] = selected;

    document.querySelectorAll('#optionsList .option-item').forEach((el, i) => {
      el.classList.toggle('selected', selected.includes(i));
    });
  }

  function attachOptionListeners() { /* Handled via inline onclick */ }

  // ── Submit step ────────────────────────────────────────────────────────────
  function submitStep() {
    const step = SCENARIO.steps[currentStep];
    let answer = stepAnswers[currentStep];

    // Collect answer from input types
    if (step.type === 'input' || step.type === 'bp_gauge') {
      const inp = $('inputAnswer');
      if (!inp || inp.value.trim() === '') {
        inp && inp.focus();
        inp && (inp.style.borderColor = '#e74c3c');
        return;
      }
      const val = step.input_type === 'number' || step.type === 'bp_gauge'
        ? parseFloat(inp.value) : inp.value.trim();
      answer = val;
      stepAnswers[currentStep] = val;
    } else if (step.type === 'cpr_compression') {
      // CPR auto-submits, so this shouldn't be called directly
      return;
    }

    if (answer === undefined || answer === null) {
      alert('Please select an answer before submitting.');
      return;
    }
    submitAnswerToServer(answer);
  }

  function submitAnswerToServer(answer) {
    // Client-side scoring: send answer to server for validation
    // For now, we store locally and validate at the end (with full server validation on finish)
    // Show placeholder feedback first
    const step = SCENARIO.steps[currentStep];
    hide($('submitBtn'));

    // Store answer
    stepAnswers[currentStep] = answer;

    // Show "checking…" feedback briefly
    showFeedback('partial', 'Checking…', 'Processing your answer…', '');

    // After a short delay, show local result
    setTimeout(() => {
      showLocalFeedback(step, answer);
    }, 400);
  }

  // ── Local feedback (no server round-trip per step) ─────────────────────────
  // Full validation happens server-side on finish()
  function showLocalFeedback(step, answer) {
    // We can't validate without correct_answer, so just acknowledge receipt
    // and advance. Server will validate all answers at the end.
    const fb = $('feedbackArea');
    fb.className = 'feedback-area feedback-partial';
    fb.innerHTML = `
      <div class="feedback-title">📝 Answer recorded</div>
      <div class="feedback-explanation">${step.explanation || 'Move to the next step.'}</div>`;

    // Disable options
    document.querySelectorAll('#optionsList .option-item').forEach(el => {
      el.classList.add('disabled');
      el.style.pointerEvents = 'none';
    });
    const inp = $('inputAnswer');
    if (inp) inp.disabled = true;

    const isLast = currentStep >= SCENARIO.steps.length - 1;
    if (isLast) {
      show($('finishBtn'));
    } else {
      show($('nextBtn'));
    }
  }

  function showFeedback(type, title, explanation, ptsText) {
    const fb = $('feedbackArea');
    const cls = type === 'correct' ? 'feedback-correct'
               : type === 'incorrect' ? 'feedback-incorrect' : 'feedback-partial';
    const icon = type === 'correct' ? '✅' : type === 'incorrect' ? '❌' : '⏳';
    fb.className = `feedback-area ${cls}`;
    fb.innerHTML = `
      <div class="feedback-title"><span class="feedback-icon">${icon}</span>${title}</div>
      <div class="feedback-explanation">${explanation}</div>
      ${ptsText ? `<div class="feedback-pts">${ptsText}</div>` : ''}`;
  }

  // ── Next step ──────────────────────────────────────────────────────────────
  function nextStep() {
    updateDot(currentStep, 'correct'); // will be corrected by server on finish
    renderStep(currentStep + 1);
  }

  // ── Finish & submit all answers ────────────────────────────────────────────
  function finish() {
    clearInterval(timerInterval);
    clearInterval(cprTimerInterval);
    clearInterval(metronomeInterval);

    const timeTaken = Math.floor((Date.now() - startTime) / 1000);
    const answers = SCENARIO.steps.map((_, i) => ({
      step_index: i,
      answer: stepAnswers[i] !== undefined ? stepAnswers[i] : null
    }));

    // Show loading state
    $('stepContent').innerHTML = `
      <div class="loading-spinner" style="flex-direction:column;gap:1rem">
        <div style="font-size:2rem">⏳</div>
        <div>Submitting and grading your answers…</div>
      </div>`;
    hide($('submitBtn'));
    hide($('nextBtn'));
    hide($('finishBtn'));

    fetch('/api/validate-attempt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scenario_id: SCENARIO.id,
        answers: answers,
        time_taken: timeTaken
      })
    })
    .then(r => r.json())
    .then(data => {
      if (data.success) {
        sessionStorage.setItem('osceResult', JSON.stringify(data.result));
        window.location.href = '/results';
      } else {
        alert('Error submitting results. Please try again.');
      }
    })
    .catch(() => alert('Network error. Please check your connection.'));
  }

  // ── Sidebar ECG ────────────────────────────────────────────────────────────
  function startSidebarECG() {
    const canvas = document.getElementById('simEcg');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;

    const wave = [
      [0, 0.5], [0.05, 0.5], [0.07, 0.45], [0.09, 0.55], [0.11, 0.5],
      [0.14, 0.5], [0.16, 0.12], [0.18, 0.88], [0.20, 0.35], [0.22, 0.5],
      [0.28, 0.5], [0.30, 0.42], [0.36, 0.42], [0.38, 0.5], [0.5, 0.5]
    ];
    function waveY(t) {
      const tMod = ((t % 1) + 1) % 1;
      for (let i = 0; i < wave.length - 1; i++) {
        const [x0, y0] = wave[i], [x1, y1] = wave[i + 1];
        if (tMod >= x0 && tMod <= x1) {
          const f = (tMod - x0) / (x1 - x0);
          return (y0 + (y1 - y0) * f) * H;
        }
      }
      return H * 0.5;
    }
    let offset = 0;
    function draw() {
      ctx.clearRect(0, 0, W, H);
      ctx.strokeStyle = '#3fb950';
      ctx.lineWidth = 1.5;
      ctx.shadowBlur = 6;
      ctx.shadowColor = '#3fb950';
      ctx.beginPath();
      for (let px = 0; px < W; px++) {
        const t = (px / W) - offset;
        const y = waveY(t);
        px === 0 ? ctx.moveTo(px, y) : ctx.lineTo(px, y);
      }
      ctx.stroke();
      offset += 2 / W / 60;
      requestAnimationFrame(draw);
    }
    draw();
  }

  // ── Public API ─────────────────────────────────────────────────────────────
  return { init, submitStep, nextStep, finish, selectOption, toggleOption, cprClick };
})();

// ── Boot ───────────────────────────────────────────────────────────────────────
window.addEventListener('DOMContentLoaded', () => SimEngine.init());

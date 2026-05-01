const API_BASE = 'http://localhost:3001/api';

const transcriptInput = document.getElementById('transcript-input');
const analyzeBtn      = document.getElementById('analyze-btn');
const charCount       = document.getElementById('char-count');
const clearBtn        = document.getElementById('clear-btn');
const sampleBtn       = document.getElementById('sample-btn');
const sampleMenu      = document.getElementById('sample-menu');
const modelSelect     = document.getElementById('model-select');
const ollamaStatus    = document.getElementById('ollama-status');
const modelBadge      = document.getElementById('model-badge');
const inputSection    = document.getElementById('input-section');
const loadingSection  = document.getElementById('loading-section');
let elapsedTimer      = null;
const resultsSection  = document.getElementById('results-section');
const errorBanner     = document.getElementById('error-banner');
const errorMessage    = document.getElementById('error-message');

let lastResult  = null;
let currentFilter = 'all';
let samplesData = [];

document.addEventListener('DOMContentLoaded', () => {
  checkOllamaHealth();
  loadSamples();
  setupEventListeners();
});

function setupEventListeners() {
  transcriptInput.addEventListener('input', () => {
    const len = transcriptInput.value.trim().length;
    charCount.textContent = `${transcriptInput.value.length.toLocaleString()} characters`;
    analyzeBtn.disabled = len < 50;
  });

  clearBtn.addEventListener('click', () => {
    transcriptInput.value = '';
    charCount.textContent = '0 characters';
    analyzeBtn.disabled = true;
  });

  sampleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    sampleMenu.classList.toggle('hidden');
  });
  document.addEventListener('click', () => sampleMenu.classList.add('hidden'));

  analyzeBtn.addEventListener('click', runAnalysis);
  document.getElementById('new-analysis-btn').addEventListener('click', showInputPanel);

  document.getElementById('copy-json-btn').addEventListener('click', () => {
    if (!lastResult) return;
    navigator.clipboard.writeText(JSON.stringify(lastResult, null, 2))
      .then(() => showToast('JSON copied to clipboard'));
  });

  document.getElementById('error-dismiss').addEventListener('click', () => {
    errorBanner.classList.add('hidden');
  });

  document.querySelectorAll('.filter-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentFilter = btn.dataset.filter;
      filterEvidence(currentFilter);
    });
  });

  const slider = document.getElementById('score-override-input');
  const overrideDisplay = document.getElementById('score-override-display');
  slider.addEventListener('input', () => {
    const v = parseInt(slider.value);
    overrideDisplay.textContent = v;
    document.getElementById('score-number').textContent = v;
    const rubricLabel = getRubricLabel(v);
    document.getElementById('score-label').textContent = rubricLabel.label;
    document.getElementById('score-band').textContent  = rubricLabel.band;
    document.getElementById('score-band').className    = `score-band-badge ${rubricLabel.bandClass}`;
    updateGauge(v);
  });
}

async function checkOllamaHealth() {
  try {
    const res  = await fetch(`${API_BASE}/health`);
    const data = await res.json();
    if (data.ollama === 'connected') {
      ollamaStatus.className = 'status-badge status-connected';
      ollamaStatus.querySelector('.status-text').textContent = 'Ollama connected';
      modelBadge.textContent = data.defaultModel;
      modelBadge.classList.remove('hidden');
      if (data.availableModels && data.availableModels.length > 0) {
        populateModelSelect(data.availableModels);
      }
    } else {
      ollamaStatus.className = 'status-badge status-disconnected';
      ollamaStatus.querySelector('.status-text').textContent = 'Ollama not running';
    }
  } catch (_) {
    ollamaStatus.className = 'status-badge status-disconnected';
    ollamaStatus.querySelector('.status-text').textContent = 'Backend offline';
  }
}

function populateModelSelect(models) {
  const select = modelSelect;
  const currentVal = select.value;
  select.innerHTML = '';
  models.forEach(m => {
    const opt = document.createElement('option');
    opt.value = m;
    opt.textContent = m;
    if (m === currentVal || m.startsWith(currentVal)) opt.selected = true;
    select.appendChild(opt);
  });
  if (!select.value) select.value = models[0];
}

async function loadSamples() {
  try {
    const res  = await fetch(`${API_BASE}/samples`);
    const data = await res.json();
    samplesData = data.samples || [];
    sampleMenu.innerHTML = '';
    samplesData.forEach(s => {
      const item = document.createElement('div');
      item.className = 'dropdown-item';
      item.innerHTML = `
        <span class="dropdown-item-name">${s.fellowName} — ${s.company}</span>
        <span class="dropdown-item-meta">${s.supervisorRole} · ${s.tenure}</span>
      `;
      item.addEventListener('click', () => {
        transcriptInput.value = s.transcript;
        charCount.textContent = `${s.transcript.length.toLocaleString()} characters`;
        analyzeBtn.disabled = false;
        sampleMenu.classList.add('hidden');
        document.getElementById('fellow-name').value   = s.fellowName || '';
        document.getElementById('fellow-tenure').value = s.tenure || '';
        transcriptInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
        transcriptInput.focus();
      });
      sampleMenu.appendChild(item);
    });
  } catch (_) {
    sampleMenu.innerHTML = '<div class="dropdown-loading">Could not load samples. Is the backend running?</div>';
  }
}

async function runAnalysis() {
  const transcript = transcriptInput.value.trim();
  if (transcript.length < 50) return;

  const fellowContext = {
    name:      document.getElementById('fellow-name').value.trim() || null,
    tenure:    document.getElementById('fellow-tenure').value.trim() || null,
    placement: document.getElementById('fellow-placement').value.trim() || null
  };
  const model = modelSelect.value;

  showLoading();

  const steps = ['step-send', 'step-extract', 'step-score', 'step-gaps'];
  const stepIntervals = [0, 15000, 45000, 90000];
  const timers = steps.map((id, i) =>
    setTimeout(() => {
      steps.forEach((s, j) => {
        const el = document.getElementById(s);
        if (j < i) el.className = 'loading-step done';
        else if (j === i) el.className = 'loading-step active';
        else el.className = 'loading-step';
      });
    }, stepIntervals[i])
  );

  const startTime = Date.now();
  const elapsedEl = document.getElementById('loading-elapsed');
  if (elapsedEl) elapsedEl.textContent = 'Elapsed: 0s';
  elapsedTimer = setInterval(() => {
    const secs = Math.floor((Date.now() - startTime) / 1000);
    if (elapsedEl) elapsedEl.textContent = `Elapsed: ${secs}s — llama3.2 may take 1–3 min on CPU`;
  }, 1000);

  try {
    const res = await fetch(`${API_BASE}/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript, fellowContext, model })
    });

    timers.forEach(t => clearTimeout(t));
    clearInterval(elapsedTimer);

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || `Server error ${res.status}`);
    }

    const data = await res.json();
    lastResult = data.result;
    renderResults(lastResult);
  } catch (err) {
    timers.forEach(t => clearTimeout(t));
    clearInterval(elapsedTimer);
    showError('Analysis Failed', err.message || 'Unexpected error. Check console.');
    showInputPanel();
  }
}

function renderResults(result) {
  document.getElementById('model-used-badge').textContent =
    result.modelUsed ? `Analyzed with: ${result.modelUsed}` : '';

  const parseBanner = document.getElementById('parse-error-banner');
  if (result.parseError) {
    parseBanner.classList.remove('hidden');
    document.getElementById('raw-output-card').classList.remove('hidden');
    document.getElementById('raw-output-text').textContent = result.rawModelOutput || '';
  } else {
    parseBanner.classList.add('hidden');
    document.getElementById('raw-output-card').classList.add('hidden');
  }

  renderScore(result.score || {});
  renderEvidence(result.evidence || []);
  renderKpis(result.kpiMapping || []);
  renderGaps(result.gaps || []);
  renderQuestions(result.followUpQuestions || []);
  showResults();
}

function renderScore(score) {
  const val = score.value || 0;
  document.getElementById('score-number').textContent = val || '–';

  const rubric = getRubricLabel(val);
  document.getElementById('score-label').textContent  = score.label || rubric.label;
  const bandEl = document.getElementById('score-band');
  bandEl.textContent = score.band || rubric.band;
  bandEl.className   = `score-band-badge ${rubric.bandClass}`;

  document.getElementById('score-confidence').textContent = `Confidence: ${score.confidence || 'medium'}`;
  document.getElementById('score-justification').textContent = score.justification || 'No justification provided.';

  const descBox = document.getElementById('score-description-box');
  const descText = document.getElementById('score-description-text');
  const signalsList = document.getElementById('score-signals-list');
  if (rubric.description) {
    descText.textContent = rubric.description;
    signalsList.innerHTML = (rubric.signals || []).map(s => `<span class="signal-chip">${escapeHtml(s)}</span>`).join('');
    descBox.style.display = 'block';
  } else {
    descBox.style.display = 'none';
  }

  const boundaryBox = document.getElementById('score-boundary-box');
  const lowerRubric = val > 1 ? getRubricLabel(val - 1) : null;
  const higherRubric = val < 10 ? getRubricLabel(val + 1) : null;
  if (lowerRubric || higherRubric) {
    document.getElementById('sbb-lower-label').textContent  = lowerRubric  ? `${val - 1} – ${lowerRubric.label}`  : '';
    document.getElementById('sbb-current-label').textContent = `${val} – ${rubric.label}`;
    document.getElementById('sbb-higher-label').textContent = higherRubric ? `${val + 1} – ${higherRubric.label}` : '';
    document.getElementById('sbb-note').textContent = rubric.boundaryNote || '';
    boundaryBox.style.display = 'block';
  } else {
    boundaryBox.style.display = 'none';
  }

  const biasSection = document.getElementById('bias-warnings-section');
  const biasList    = document.getElementById('bias-warnings-list');
  const warnings = score.biasWarnings || [];
  if (warnings.length > 0) {
    biasList.innerHTML = warnings.map(w => `<li>${escapeHtml(w)}</li>`).join('');
    biasSection.classList.remove('hidden');
  } else {
    biasSection.classList.add('hidden');
  }

  updateGauge(val);

  const slider = document.getElementById('score-override-input');
  slider.value = val;
  document.getElementById('score-override-display').textContent = val;
}

function updateGauge(val) {
  const arc = document.getElementById('gauge-arc');
  const circumference = 314;
  const pct = Math.max(0, Math.min(10, val)) / 10;
  arc.style.strokeDashoffset = circumference - pct * circumference;
  if (val <= 3) arc.style.stroke = 'var(--score-low)';
  else if (val <= 6) arc.style.stroke = 'var(--score-mid)';
  else arc.style.stroke = 'var(--score-high)';
}

function renderEvidence(evidence) {
  const list = document.getElementById('evidence-list');
  if (!evidence.length) {
    list.innerHTML = '<p style="color:var(--text-muted);font-size:13px;">No evidence items extracted.</p>';
    return;
  }
  list.innerHTML = evidence.map((e, i) => {
    const signal     = (e.signal || 'neutral').toLowerCase();
    const layer      = (e.layer || 'layer1').toLowerCase();
    const dim        = (e.dimension || '').toLowerCase();
    const effortType = (e.effortType || 'personal').toLowerCase();
    const lacksInit  = e.lacksInitiative === true;
    return `
      <div class="evidence-item ${signal}" data-signal="${signal}" data-layer="${layer}" data-index="${i}">
        <p class="evidence-quote">${escapeHtml(e.quote || '')}</p>
        <div class="evidence-meta">
          <span class="evidence-tag tag-${signal}">${capitalise(signal)}</span>
          <span class="evidence-tag ${layer === 'layer2' ? 'tag-layer2' : 'tag-layer1'}">${layer === 'layer2' ? '🔧 Layer 2 — Systems' : 'Layer 1 — Execution'}</span>
          <span class="evidence-tag ${effortType === 'system' ? 'tag-effort-system' : 'tag-effort-personal'}">${effortType === 'system' ? '✓ System effort' : '~ Personal effort'}</span>
          ${lacksInit ? '<span class="evidence-tag tag-no-initiative">⚠ No Initiative</span>' : ''}
          ${dim ? `<span class="evidence-tag tag-dim">${formatDimension(dim)}</span>` : ''}
        </div>
        <p class="evidence-interpretation">${escapeHtml(e.interpretation || '')}</p>
      </div>`;
  }).join('');
}

function filterEvidence(filter) {
  document.querySelectorAll('.evidence-item').forEach(el => {
    const signal = el.dataset.signal;
    const layer  = el.dataset.layer;
    if (filter === 'all') { el.style.display = ''; return; }
    if (filter === 'layer1') { el.style.display = layer === 'layer1' ? '' : 'none'; return; }
    if (filter === 'layer2') { el.style.display = layer === 'layer2' ? '' : 'none'; return; }
    el.style.display = signal === filter ? '' : 'none';
  });
}

const KPI_DESCRIPTIONS = {
  lead_generation: 'New potential customers identified and contacted',
  lead_conversion: 'Percentage of leads that become paying customers',
  upselling:       'Selling more to existing customers',
  cross_selling:   'Selling additional products to existing customers',
  nps:             'Customer satisfaction and likelihood to recommend',
  pat:             'Profit After Tax — bottom-line profitability',
  tat:             'Turnaround Time — process completion speed',
  quality:         'Defect rates, rejection rates, customer complaints'
};

function renderKpis(kpis) {
  const grid = document.getElementById('kpi-list');
  if (!kpis.length) {
    grid.innerHTML = '<p class="kpi-empty">No KPI connections identified in transcript.</p>';
    return;
  }
  grid.innerHTML = kpis.map(k => {
    const type     = (k.systemOrPersonal || 'personal').toLowerCase();
    const strength = (k.kpiStrength || 'moderate').toLowerCase();
    const survives = k.survivesWithoutFellow === true;
    const isWeak   = strength === 'weak';
    const kpiDesc  = KPI_DESCRIPTIONS[k.kpiId] || '';
    return `
      <div class="kpi-item ${isWeak ? 'kpi-item-weak' : ''}">
        <div class="kpi-header">
          <span class="kpi-name">${escapeHtml(k.kpi || k.kpiId || 'KPI')}</span>
          <span class="kpi-type-badge kpi-type-${type}">${type === 'system' ? '&#10003; System' : '~ Personal'}</span>
        </div>
        ${kpiDesc ? `<p class="kpi-def">${escapeHtml(kpiDesc)}</p>` : ''}
        <div class="kpi-badges">
          <span class="kpi-strength-badge kpi-strength-${strength}">${capitalise(strength)} signal</span>
          <span class="kpi-survive-badge ${survives ? 'survive-yes' : 'survive-no'}">${survives ? '&#10003; Survives Fellow' : '&#10007; Stops with Fellow'}</span>
        </div>
        <p class="kpi-evidence">${escapeHtml(k.evidence || '')}</p>
        ${k.note ? `<p class="kpi-note">${escapeHtml(k.note)}</p>` : ''}
      </div>`;
  }).join('');
}

function renderGaps(gaps) {
  const list = document.getElementById('gaps-list');
  if (!gaps.length) {
    list.innerHTML = '<p class="no-gaps">✓ No major gaps detected. All 4 assessment dimensions were covered.</p>';
    return;
  }
  list.innerHTML = gaps.map(g => {
    const sev  = (g.severity || 'moderate').toLowerCase();
    const icon = sev === 'critical' ? '🔴' : sev === 'moderate' ? '🟡' : '⚪';
    return `
      <div class="gap-item gap-${sev}">
        <span class="gap-icon">${icon}</span>
        <div class="gap-body">
          <span class="gap-label">${escapeHtml(g.dimensionLabel || formatDimension(g.dimension || ''))}</span>
          <p class="gap-detail">${escapeHtml(g.detail || '')}</p>
          <span class="gap-severity sev-${sev}">${capitalise(sev)}</span>
        </div>
      </div>`;
  }).join('');
}

function renderQuestions(questions) {
  const list = document.getElementById('questions-list');
  if (!questions.length) {
    list.innerHTML = '<p style="color:var(--text-muted);font-size:13px;">No follow-up questions generated.</p>';
    return;
  }
  list.innerHTML = questions.map((q, i) => `
    <div class="question-item">
      <span class="question-num">${i + 1}</span>
      <div class="question-body">
        <p class="question-text">${escapeHtml(q.question || '')}</p>
        ${q.targetGap ? `<span class="question-target">Targets: ${formatDimension(q.targetGap)}</span>` : ''}
        ${q.lookingFor ? `<p class="question-looking"><strong>Looking for:</strong> ${escapeHtml(q.lookingFor)}</p>` : ''}
      </div>
    </div>`).join('');
}

function showLoading() {
  inputSection.classList.add('hidden');
  loadingSection.classList.remove('hidden');
  resultsSection.classList.add('hidden');
  ['step-send','step-extract','step-score','step-gaps'].forEach((id, i) => {
    document.getElementById(id).className = i === 0 ? 'loading-step active' : 'loading-step';
  });
  const elapsedEl = document.getElementById('loading-elapsed');
  if (elapsedEl) elapsedEl.textContent = 'Elapsed: 0s';
  clearInterval(elapsedTimer);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function showResults() {
  loadingSection.classList.add('hidden');
  inputSection.classList.add('hidden');
  resultsSection.classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function showInputPanel() {
  resultsSection.classList.add('hidden');
  loadingSection.classList.add('hidden');
  inputSection.classList.remove('hidden');
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function showError(title, msg) {
  document.getElementById('error-title').textContent = title;
  errorMessage.textContent = msg;
  errorBanner.classList.remove('hidden');
  setTimeout(() => errorBanner.classList.add('hidden'), 10000);
}

function showToast(msg) {
  const t = document.createElement('div');
  t.style.cssText = 'position:fixed;bottom:80px;left:50%;transform:translateX(-50%);background:#2dd4bf;color:#000;padding:8px 20px;border-radius:20px;font-size:13px;font-weight:600;z-index:300;';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2500);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function capitalise(str) {
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : '';
}

function formatDimension(dim) {
  const map = {
    execution:             'Driving Execution',
    systems_building:      'Systems Building',
    kpi_impact:            'KPI Impact',
    change_management:     'Change Management',
    problem_identification:'Problem Identification'
  };
  return map[dim] || capitalise(dim.replace(/_/g, ' '));
}

function getRubricLabel(score) {
  const levels = [
    { min:10, label:'Exceptional Performer',       band:'Performance',    bandClass:'band-performance',  description:'Excels in identifying, solving, and executing solutions flawlessly. Delivers extraordinary results that others can learn from.',  signals:['Flawless execution','Others learn from their work','Creates replicable systems','Organizational impact'],                         boundaryNote:'' },
    { min: 9, label:'Innovative and Experimental', band:'Performance',    bandClass:'band-performance',  description:'Actively solves problems, experiments with solutions, and builds models or MVPs to address challenges.',                          signals:['Tests multiple approaches','Iterates on solutions','Builds new tools','Creates things that did not exist'],                           boundaryNote:'Score 9 vs 10: At 9 the Fellow is building and experimenting. At 10 their work becomes a model others replicate.' },
    { min: 8, label:'Problem Solver',              band:'Performance',    bandClass:'band-performance',  description:'Identifies problems and proactively suggests creative and practical solutions — builds fixes, not just reports.',                 signals:['Builds solutions not just reports','Proposes and implements fixes','Creates tools or processes'],                                    boundaryNote:'Score 7 vs 8: At 7 the Fellow spots the problem. At 8 they build the solution.' },
    { min: 7, label:'Problem Identifier',          band:'Performance',    bandClass:'band-performance',  description:'Productively identifies problem areas or challenges that need attention — expands scope beyond assigned tasks.',                  signals:['Spots patterns','Flags issues proactively','Notices what others miss','Expands scope beyond assignments'],                          boundaryNote:'Score 6 vs 7: At 6 the Fellow executes tasks defined by others. At 7 they independently identify problems the supervisor did not ask about.' },
    { min: 6, label:'Reliable and Productive',     band:'Productivity',   bandClass:'band-productivity', description:'Completes all assigned tasks efficiently and shows high reliability. High trust from supervisor — give task and forget.',          signals:['High trust from supervisor','Give task and forget','Efficient execution','No follow-up needed'],                                    boundaryNote:'Score 6 vs 7: At 6 the Fellow takes initiative within assigned scope. At 7 they expand the scope themselves.' },
    { min: 5, label:'Consistent Performer',        band:'Productivity',   bandClass:'band-productivity', description:'Meets required standards, serious about work, shows consistent productivity — but does not exceed the scope given.',              signals:['Reliable','Does what is asked','Meets standards','Does not exceed scope'],                                                          boundaryNote:'Score 5 vs 6: At 5 the Fellow is consistent. At 6 the supervisor gives tasks and forgets about them entirely.' },
    { min: 4, label:'Careless and Inconsistent',   band:'Productivity',   bandClass:'band-productivity', description:'Moderately productive but careless — output quality varies. Needs better discipline to improve.',                               signals:['Inconsistent quality','Sometimes good sometimes sloppy','Produces output but unreliable'],                                          boundaryNote:'Score 4 vs 5: At 4 the Fellow produces output but it is unreliable. At 5 they consistently meet standards.' },
    { min: 3, label:'Motivated but Directionless', band:'Need Attention', bandClass:'band-need',         description:'Highly motivated but does not know where or how to focus efforts. Energy without direction.',                                   signals:['Enthusiastic but unfocused','Wants to help but does not know how','Energy without direction'],                                      boundaryNote:'Score 3 vs 4: At 3 the Fellow has motivation but no output. At 4 they produce output, however inconsistently.' },
    { min: 2, label:'Lacks Discipline',            band:'Need Attention', bandClass:'band-need',         description:'Works only when instructed by a manager. Lacks self-initiative entirely.',                                                     signals:['Waits for instructions','No self-direction','Does minimum when told'],                                                              boundaryNote:'' },
    { min: 1, label:'Not Interested',              band:'Need Attention', bandClass:'band-need',         description:'Shows no interest in work or tasks. Disengaged, does not attempt work, no visible effort.',                                   signals:['Disengaged','Does not attempt work','No visible effort'],                                                                           boundaryNote:'' }
  ];
  return levels.find(l => score >= l.min) || levels[levels.length - 1];
}

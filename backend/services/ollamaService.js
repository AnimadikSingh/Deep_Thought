/**
 * ollamaService.js
 * Handles all communication with the local Ollama API.
 * Implements structured prompt engineering + robust JSON parsing with fallback.
 *
 * Prompt improvements (v2):
 *  - Minimum 4 quotes enforced
 *  - Both positive AND negative signals required
 *  - lacksInitiative flag per evidence item
 *  - effortType (personal vs system) per evidence item
 *  - kpiStrength (strong/moderate/weak) with "weak or indirect mapping:" prefix
 *  - survivesWithoutFellow boolean per KPI
 */

const fetch = require('node-fetch');
const rubricData = require('../data/rubric.json');

const OLLAMA_URL = 'http://localhost:11434/api/generate';
const DEFAULT_MODEL = process.env.OLLAMA_MODEL || 'llama3.2';

// ─── Prompt Builder ────────────────────────────────────────────────────────────
function buildAnalysisPrompt(transcript, fellowContext) {
  const rubricLevels = rubricData.rubric.bands
    .flatMap(b => b.levels)
    .map(l => `  Score ${l.score} — "${l.label}": ${l.description}. Signals: ${l.signals.join(', ')}.`)
    .join('\n');

  const kpiList = rubricData.kpis
    .map(k => `  - ${k.label} (${k.id}): ${k.description}`)
    .join('\n');

  const dimensions = rubricData.assessmentDimensions
    .map(d => `  - ${d.label} (${d.id}): ${d.description}`)
    .join('\n');

  const fellowInfo = fellowContext
    ? `Fellow: ${fellowContext.name || 'Unknown'}, Tenure: ${fellowContext.tenure || 'Unknown'}, Placement goal: ${fellowContext.placement || 'Not specified'}`
    : 'Fellow context not provided.';

  return `You are a performance analyst for DeepThought, a B2B consulting company that embeds early-career Fellows inside Indian manufacturing SMEs. Analyze the supervisor transcript and produce a structured assessment for a psychology intern to review.

CORE RULES:
1. Return ONLY valid JSON. No preamble, no explanation, no markdown code blocks.
2. Ground every claim in the transcript. Do not invent or assume.
3. Critical scoring rule: Score 6 = executes tasks assigned by others. Score 7 = independently identifies problems the supervisor did NOT ask about. Never blur this boundary.
4. Watch for supervisor biases:
   - Helpfulness bias: "He handles all my calls" is task absorption (5-6), not systems building.
   - Presence bias: "She's always on the floor" is not systems building evidence.
   - Halo/horn effect: One big story coloring the whole assessment.
   - Recency bias: Supervisor only remembering the last 2 weeks.
5. Layer 1 = task execution (doing, coordinating, attending). Layer 2 = systems building (trackers, SOPs, processes that outlive the Fellow). Only Layer 1 evidence = max score 6.
6. Survivability test: If the Fellow left tomorrow, would any system they built keep running? No → task execution only (max score 6).

FELLOW CONTEXT:
${fellowInfo}

SCORING RUBRIC (1-10):
${rubricLevels}

CRITICAL BOUNDARY 6 vs 7:
- Score 6: "He does everything I give him. Very reliable." → executes tasks defined by others.
- Score 7: "She noticed our rejection rate goes up on Mondays and started tracking why." → independently expands scope.
The difference is INITIATIVE DIRECTION. Score 6 = initiative within assigned scope. Score 7 = initiative that expands scope.

ASSESSMENT DIMENSIONS — check all 4:
${dimensions}

BUSINESS KPIs — map Fellow's work to these only if transcript supports it:
${kpiList}

═══════════════════════════════
EVIDENCE EXTRACTION — MANDATORY RULES
═══════════════════════════════

RULE A — MINIMUM QUOTES:
Extract at minimum 4 verbatim quotes from the transcript. For long transcripts extract 5-6. Use the supervisor's exact words, not summaries.

RULE B — BALANCED SIGNALS (STRICTLY ENFORCED):
You MUST include at least one "positive" AND at least one "negative" signal.
- Returning all-positive evidence is FORBIDDEN even if the supervisor is enthusiastic.
- Returning all-negative evidence is FORBIDDEN even if the supervisor is critical.
- If the supervisor is uniformly positive: look for hedging ("he still needs to learn"), implicit gaps ("he does what I tell him" implies no independent initiative), or wishes ("I wish he would push back sometimes").
- If the supervisor is uniformly critical: find the one thing they grudgingly acknowledge.

RULE C — INITIATIVE FLAG:
Set "lacksInitiative": true for each quote if any of these apply:
  - Fellow only acts when told ("If I tell him, he does it")
  - Fellow does not push back or suggest alternatives
  - Fellow does not expand beyond what was asked
  - Fellow waits for instructions rather than acting proactively
Set "lacksInitiative": false ONLY when the quote shows the Fellow independently identifying a problem, proactively expanding scope, or acting before being asked.

RULE D — EFFORT TYPE:
Set "effortType" for each quote:
  - "personal" — work only happens because the Fellow is physically doing it. Stops when Fellow leaves.
  - "system" — Fellow created something (tracker, SOP, process, dashboard) that others use and that would continue without the Fellow.
  Default to "personal" if unclear.
  In interpretation: if effortType is "personal", you MUST write "Stops if Fellow leaves." somewhere in that sentence.
  If effortType is "system", you MUST write "Continues without Fellow." somewhere in that sentence.

═══════════════════════════════
KPI MAPPING — MANDATORY RULES
═══════════════════════════════

RULE E — KPI STRENGTH:
Set "kpiStrength" for each KPI:
  - "strong" — transcript explicitly attributes a measurable outcome to the Fellow's specific action.
  - "moderate" — improvement is mentioned but Fellow's specific contribution is implied not stated.
  - "weak" — connection is indirect or inferred (Fellow's task touches this KPI area but no outcome is stated).
  When kpiStrength is "weak", the "evidence" field MUST start with: "weak or indirect mapping:"

RULE F — SURVIVABILITY:
Set "survivesWithoutFellow": true ONLY if the KPI improvement is tied to a system/process the Fellow built that others now use. Set false if it depends on the Fellow personally doing the work.

RULE G — NO FABRICATION:
If the transcript has no evidence connecting to a KPI, do NOT include it. Return empty array if no KPIs are supported. Only map KPIs where the transcript explicitly mentions the Fellow's work affecting that business area.

SUPERVISOR TRANSCRIPT:
"""
${transcript}
"""

OUTPUT — Return EXACTLY this JSON with no text before or after:
{
  "score": {
    "value": <integer 1-10>,
    "label": "<exact label from rubric>",
    "band": "<Need Attention|Productivity|Performance>",
    "justification": "<2-3 sentences citing specific evidence. Must address: (1) what Layer 1 vs Layer 2 evidence exists, (2) whether any system survives without the Fellow, (3) why this score and not one higher or lower>",
    "confidence": "<low|medium|high>",
    "biasWarnings": ["<any supervisor bias detected with specific example from the transcript>"]
  },
  "evidence": [
    {
      "quote": "<exact verbatim quote — ARRAY MUST HAVE MINIMUM 4 ITEMS — MUST include at least 1 positive AND at least 1 negative>",
      "signal": "<positive|negative|neutral>",
      "dimension": "<execution|systems_building|kpi_impact|change_management>",
      "layer": "<layer1|layer2>",
      "lacksInitiative": <true|false>,
      "effortType": "<personal|system>",
      "interpretation": "<1-2 sentences. If effortType=personal: include 'Stops if Fellow leaves.' If lacksInitiative=true: state explicitly what initiative signal is absent. If effortType=system: include 'Continues without Fellow.'>"
    }
  ],
  "kpiMapping": [
    {
      "kpi": "<kpi label>",
      "kpiId": "<one of: lead_generation|lead_conversion|upselling|cross_selling|nps|pat|tat|quality>",
      "evidence": "<transcript basis — if weak/indirect, start with 'weak or indirect mapping:'>",
      "kpiStrength": "<strong|moderate|weak>",
      "systemOrPersonal": "<system|personal>",
      "survivesWithoutFellow": <true|false>,
      "note": "<state whether improvement is tied to a Fellow-built system or personal effort. If personal, flag: improvement may not persist after Fellow leaves.>"
    }
  ],
  "gaps": [
    {
      "dimension": "<execution|systems_building|kpi_impact|change_management>",
      "dimensionLabel": "<human readable label>",
      "severity": "<critical|moderate|minor>",
      "detail": "<what is missing and why it matters>"
    }
  ],
  "followUpQuestions": [
    {
      "question": "<specific question for intern to ask in next call>",
      "targetGap": "<dimension this targets>",
      "lookingFor": "<what a strong vs weak answer would look like>"
    }
  ]
}

Return ONLY the JSON. No text before or after. No markdown.`;
}

// ─── JSON Parser with Fallback ──────────────────────────────────────────────
function parseStructuredResponse(rawText) {
  const text = rawText.trim();

  // Layer 1: Direct parse
  try {
    return { success: true, data: JSON.parse(text) };
  } catch (_) {}

  // Layer 2: Strip markdown code fences
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenceMatch) {
    try {
      return { success: true, data: JSON.parse(fenceMatch[1].trim()) };
    } catch (_) {}
  }

  // Layer 3: Find outermost JSON object
  const braceStart = text.indexOf('{');
  const braceEnd = text.lastIndexOf('}');
  if (braceStart !== -1 && braceEnd !== -1 && braceEnd > braceStart) {
    try {
      return { success: true, data: JSON.parse(text.slice(braceStart, braceEnd + 1)) };
    } catch (_) {}
  }

  // Layer 4: Partial failure
  return {
    success: false,
    rawText: text,
    error: 'Could not parse structured JSON from model response. Raw output preserved below.',
    data: null
  };
}

// ─── Validation ────────────────────────────────────────────────────────────
function validateAndFillGaps(parsed) {
  const result = { ...parsed };

  if (!result.score || typeof result.score.value !== 'number') {
    result.score = {
      value: 0,
      label: 'Parse Error',
      band: 'Unknown',
      justification: 'Score could not be extracted from model response.',
      confidence: 'low',
      biasWarnings: []
    };
  }

  if (!Array.isArray(result.evidence)) result.evidence = [];
  if (!Array.isArray(result.kpiMapping)) result.kpiMapping = [];
  if (!Array.isArray(result.gaps)) result.gaps = [];
  if (!Array.isArray(result.followUpQuestions)) result.followUpQuestions = [];

  // Clamp score
  if (result.score.value < 1 || result.score.value > 10) {
    result.score.value = Math.max(1, Math.min(10, result.score.value));
  }

  // Post-process: warn if evidence balance is missing
  const signals = result.evidence.map(e => e.signal);
  const hasPositive = signals.includes('positive');
  const hasNegative = signals.includes('negative');
  if (!hasPositive || !hasNegative) {
    if (!result.score.biasWarnings) result.score.biasWarnings = [];
    result.score.biasWarnings.push(
      'Evidence balance warning: model did not return both positive and negative signals. Review evidence manually.'
    );
  }

  return result;
}

// ─── Main Export ───────────────────────────────────────────────────────────
async function analyzeTranscript(transcript, fellowContext = null, model = DEFAULT_MODEL) {
  if (!transcript || transcript.trim().length < 50) {
    throw new Error('Transcript is too short. Please paste a real supervisor transcript.');
  }

  const prompt = buildAnalysisPrompt(transcript, fellowContext);

  let ollamaResponse;
  try {
    const response = await fetch(OLLAMA_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        prompt,
        stream: false,
        options: {
          temperature: 0.1,
          top_p: 0.9,
          num_predict: 4096
        }
      }),
      timeout: 180000  // 3-min timeout; v2 prompt is longer
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Ollama returned ${response.status}: ${errText}`);
    }

    ollamaResponse = await response.json();
  } catch (err) {
    if (err.code === 'ECONNREFUSED') {
      throw new Error('Cannot connect to Ollama. Make sure Ollama is running: run "ollama serve" or start the Ollama desktop app.');
    }
    throw err;
  }

  const rawText = ollamaResponse.response || '';
  const parseResult = parseStructuredResponse(rawText);

  if (!parseResult.success) {
    return {
      parseError: true,
      errorMessage: parseResult.error,
      rawModelOutput: parseResult.rawText,
      modelUsed: model,
      score: { value: 0, label: 'Parse Error', band: 'Unknown', justification: parseResult.error, confidence: 'low', biasWarnings: [] },
      evidence: [],
      kpiMapping: [],
      gaps: [],
      followUpQuestions: []
    };
  }

  const validated = validateAndFillGaps(parseResult.data);
  validated.modelUsed = model;
  validated.parseError = false;

  return validated;
}

async function checkOllamaHealth() {
  try {
    const response = await fetch('http://localhost:11434/api/tags', { timeout: 5000 });
    if (!response.ok) return { healthy: false, models: [] };
    const data = await response.json();
    const models = (data.models || []).map(m => m.name);
    return { healthy: true, models };
  } catch (_) {
    return { healthy: false, models: [] };
  }
}

module.exports = { analyzeTranscript, checkOllamaHealth, DEFAULT_MODEL };

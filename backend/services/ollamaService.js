/**
 * ollamaService.js
 * Handles all communication with the local Ollama API.
 * Implements structured prompt engineering + robust JSON parsing with fallback.
 */

const fetch = require('node-fetch');
const rubricData = require('../data/rubric.json');

const OLLAMA_URL = 'http://localhost:11434/api/generate';
const DEFAULT_MODEL = process.env.OLLAMA_MODEL || 'llama3.2';

// ─── Prompt Builder ────────────────────────────────────────────────────────────
/**
 * Builds the analysis prompt. Design decision: single consolidated prompt
 * rather than multiple chained calls. Rationale: for a 10-minute intern
 * workflow, latency matters more than marginal output quality gains from
 * multi-turn prompting. We compensate by providing extremely detailed
 * instructions, explicit rubric data, and a strict JSON schema.
 */
function buildAnalysisPrompt(transcript, fellowContext) {
  // Serialize rubric levels for injection into prompt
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

  return `You are a performance analyst for DeepThought, a B2B consulting company that embeds early-career Fellows inside Indian manufacturing SMEs. Your job is to analyze supervisor feedback transcripts and produce a structured assessment for psychology interns to review.

CRITICAL INSTRUCTIONS — READ CAREFULLY:
1. You must return ONLY valid JSON — no preamble, no explanation, no markdown code blocks.
2. Your analysis must be grounded in evidence from the transcript. Do not invent or assume.
3. The most important scoring rule: Score 6 = reliable executor of assigned tasks. Score 7 = independently identifies problems the supervisor didn't ask about. This boundary is critical — do not blur it.
4. Watch for supervisor biases:
   - Helpfulness bias: "She handles all my calls now" sounds great but is actually task absorption (score 5-6), NOT systems building.
   - Presence bias: "He's always on the floor" is not evidence of systems building.
   - Halo/horn effect: One strong story coloring the whole assessment.
   - Recency bias: Supervisor remembering only the last 2 weeks.
5. Distinguish Layer 1 (task execution: doing things, coordinating, attending meetings) from Layer 2 (systems building: creating trackers, SOPs, processes that run without the Fellow). A Fellow who only does Layer 1 should NOT score above 6 regardless of supervisor enthusiasm.
6. The "Survivability Test": If the Fellow left tomorrow, would any system they built keep running without them? If no → task execution only (max score 6).

FELLOW CONTEXT:
${fellowInfo}

SCORING RUBRIC (1-10):
${rubricLevels}

CRITICAL BOUNDARY — 6 vs 7:
- Score 6 example: "He does everything I give him. I don't have to follow up. Very reliable." → Executes tasks defined by others.
- Score 7 example: "She noticed that our rejection rate goes up on Mondays and started tracking why." → Identifies problems the supervisor hadn't articulated.
The difference is INITIATIVE DIRECTION. A score 6 takes initiative within assigned scope. A score 7 EXPANDS the scope.

ASSESSMENT DIMENSIONS (check all 4 in the transcript):
${dimensions}

BUSINESS KPIs (map Fellow's work to these):
${kpiList}

SUPERVISOR TRANSCRIPT TO ANALYZE:
"""
${transcript}
"""

OUTPUT FORMAT — Return EXACTLY this JSON structure with no additional text:
{
  "score": {
    "value": <integer 1-10>,
    "label": "<exact label from rubric>",
    "band": "<Need Attention|Productivity|Performance>",
    "justification": "<2-3 sentences citing specific evidence from the transcript. Explicitly address: what Layer 1 vs Layer 2 evidence exists, and why this score and not one point higher or lower>",
    "confidence": "<low|medium|high>",
    "biasWarnings": ["<list any supervisor biases detected, e.g., 'Helpfulness bias: supervisor praises task absorption as if it were systems work'>"]
  },
  "evidence": [
    {
      "quote": "<exact verbatim quote from transcript>",
      "signal": "<positive|negative|neutral>",
      "dimension": "<execution|systems_building|kpi_impact|change_management>",
      "layer": "<layer1|layer2>",
      "interpretation": "<1-2 sentence analysis of what this quote reveals, including any bias or misreading risk>"
    }
  ],
  "kpiMapping": [
    {
      "kpi": "<kpi label>",
      "kpiId": "<kpi id>",
      "evidence": "<what in the transcript connects to this KPI>",
      "systemOrPersonal": "<system|personal>",
      "note": "<if personal, explain why this doesn't constitute a sustainable system>"
    }
  ],
  "gaps": [
    {
      "dimension": "<execution|systems_building|kpi_impact|change_management>",
      "dimensionLabel": "<human readable label>",
      "severity": "<critical|moderate|minor>",
      "detail": "<what is missing and why it matters for a complete assessment>"
    }
  ],
  "followUpQuestions": [
    {
      "question": "<specific question for the intern to ask in the next call>",
      "targetGap": "<which dimension this targets>",
      "lookingFor": "<what a strong vs weak answer would look like>"
    }
  ]
}

Remember: Return ONLY the JSON object. No text before or after. No markdown. No explanation.`;
}

// ─── JSON Parser with Fallback ──────────────────────────────────────────────
/**
 * Parses LLM response text into structured JSON.
 * Challenge 2 approach: multi-layer extraction before giving up.
 *   Layer 1: Direct JSON.parse (succeeds ~70% of the time)
 *   Layer 2: Extract JSON from markdown code block  
 *   Layer 3: Find first { ... } block with regex
 *   Layer 4: Return partial error object so frontend can show what we got
 */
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

  // Layer 4: Partial failure — return raw text so intern sees something
  return {
    success: false,
    rawText: text,
    error: 'Could not parse structured JSON from model response. Raw output preserved below.',
    data: null
  };
}

// ─── Validation ────────────────────────────────────────────────────────────
/**
 * Validates that all required sections are present in the parsed output.
 * Fills in placeholder gaps if a section is missing — never silently drops data.
 */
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

  // Clamp score to valid range
  if (result.score.value < 1 || result.score.value > 10) {
    result.score.value = Math.max(1, Math.min(10, result.score.value));
  }

  return result;
}

// ─── Main Export ───────────────────────────────────────────────────────────
/**
 * Primary analysis function called by the route handler.
 * @param {string} transcript - Raw supervisor transcript text
 * @param {object} fellowContext - Optional metadata about the Fellow
 * @param {string} model - Ollama model name (defaults to env var or llama3.2)
 */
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
          temperature: 0.1,      // Low temperature for consistent structured output
          top_p: 0.9,
          num_predict: 4096      // Enough tokens for full JSON response
        }
      }),
      timeout: 120000            // 2-minute timeout for larger models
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
    // Return partial result with raw text so intern still gets something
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

/**
 * Checks if Ollama is reachable and returns available models.
 */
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

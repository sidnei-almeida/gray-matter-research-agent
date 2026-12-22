import { checkLlm } from './_lib/llm.js';
import { sendJson, withApi } from './_lib/http.js';

export default withApi(['GET'], async (req, res) => {
  const llm = await checkLlm();

  sendJson(res, 200, {
    status: llm.ready ? 'healthy' : `degraded: ${llm.reason}`,
    agent_initialized: llm.ready,
    model: llm.model,
    available_tools: ['Web Search', 'Wikipedia', 'ArXiv', 'Calculator'],
    version: '4.0.0',
    runtime: 'nodejs',
  });
});

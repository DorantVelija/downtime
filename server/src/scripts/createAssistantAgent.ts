// One-off setup: creates the ElevenLabs hands-free *assistant* agent ("talk to your
// calendar"). It has one client tool, `app_command`, which the browser implements by
// sending the request to POST /api/voice/command, so all the real logic stays in this app.
// Run with: npm run create-assistant   (requires ELEVENLABS_API_KEY in .env)
// Then add the printed ELEVENLABS_ASSISTANT_AGENT_ID line to server/.env and restart.
import 'dotenv/config';

const apiKey = process.env.ELEVENLABS_API_KEY;
if (!apiKey) {
  console.error('Set ELEVENLABS_API_KEY in server/.env first.');
  process.exit(1);
}

const API = 'https://api.elevenlabs.io/v1/convai';
const headers = { 'xi-api-key': apiKey, 'Content-Type': 'application/json' };

const toolConfig = {
  type: 'client',
  name: 'app_command',
  description:
    "Runs a request against the user's Downtime and returns a short sentence to say back. " +
    'Use it for EVERYTHING about their calendar or energy: checking battery/week, adding events, asking whether ' +
    'they should go to something, adding/removing/resizing recharge blocks, cancelling events, logging how an event ' +
    'went, turning autopilot on/off, and answering yes/no to a confirmation it asked for.',
  parameters: {
    type: 'object',
    properties: {
      command: {
        type: 'string',
        description:
          'The user\'s request as one plain English sentence with all details, e.g. "add dinner with Ana friday at 7", ' +
          '"how\'s my battery", "should I go to the party on saturday", "block 2 hours after the offsite", ' +
          '"the dinner was fun but draining", "yes".',
      },
    },
    required: ['command'],
  },
  expects_response: true,
  response_timeout_secs: 20,
};

const prompt = `You are the voice of the Downtime: a calm, warm assistant that protects the user's social energy.
Today is {{today}}, the time is {{now}}.

For anything about the user's calendar, energy, events, people or recharge time, call the app_command tool with the
user's request rephrased as one clear sentence that keeps every detail (who, what, which day, what time, how long).
Then say the tool's reply back naturally, in one or two short sentences. Never invent calendar data or numbers;
only use what the tool returns. If the tool asks for a yes/no confirmation, ask the user, then call app_command
again with just "yes" or "no".

Keep your own turns short. You can chain several requests in one conversation. When the user says they're done,
say goodbye briefly.`;

async function createTool(): Promise<string | null> {
  const res = await fetch(`${API}/tools`, { method: 'POST', headers, body: JSON.stringify({ tool_config: toolConfig }) });
  if (!res.ok) {
    console.warn(`Standalone tool creation failed (${res.status}): ${await res.text()}`);
    return null;
  }
  const data = (await res.json()) as { id?: string; tool_id?: string };
  return data.id ?? data.tool_id ?? null;
}

async function createAgent(promptConfig: Record<string, unknown>) {
  return fetch(`${API}/agents/create`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      name: 'Downtime Assistant',
      conversation_config: {
        agent: {
          prompt: { prompt, ...promptConfig },
          first_message: 'Hi! What should I do with your calendar?',
          language: 'en',
        },
      },
    }),
  });
}

async function main() {
  // Current API: create the tool first, then reference it by id.
  const toolId = await createTool();
  let response = toolId ? await createAgent({ tool_ids: [toolId] }) : null;

  // Fallback for accounts/API versions that still take tools inline on the agent.
  if (!response || !response.ok) {
    if (response) console.warn(`Agent creation with tool_ids failed (${response.status}): ${await response.text()}`);
    console.warn('Retrying with the tool defined inline...');
    response = await createAgent({ tools: [toolConfig] });
  }

  if (!response.ok) {
    console.error('Failed to create the assistant agent:', await response.text());
    console.error(
      '\nYou can also create it in the ElevenLabs dashboard: new agent -> add a Client tool named "app_command" with one ' +
        'required string parameter "command", tick "Wait for response", paste the prompt from this file, then copy the agent id.'
    );
    process.exit(1);
  }

  const data = (await response.json()) as { agent_id: string };
  console.log('\nAssistant agent created. Add this to server/.env, then restart the server:\n');
  console.log(`ELEVENLABS_ASSISTANT_AGENT_ID=${data.agent_id}\n`);
}

main();

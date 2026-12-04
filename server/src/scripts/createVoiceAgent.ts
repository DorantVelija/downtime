// One-off setup: creates the ElevenLabs Conversational AI agent used for post-event voice
// check-ins, then prints the agent_id to add to .env as ELEVENLABS_AGENT_ID.
// Run with: npm run create-agent (requires ELEVENLABS_API_KEY in .env)
import 'dotenv/config';

const apiKey = process.env.ELEVENLABS_API_KEY;
if (!apiKey) {
  console.error('Set ELEVENLABS_API_KEY in server/.env first.');
  process.exit(1);
}

const prompt = `You are a quick, warm post-event check-in voice for the Social Battery Calendar app.
You will be told the name of an event the user just attended. In under 30 seconds of conversation:
1. Ask briefly how it went.
2. Let them describe it in their own words - don't interrupt.
3. If they don't mention it, gently ask whether it drained or recharged them, and roughly how much.
Keep your own turns very short (1 sentence). End the conversation naturally once you have enough
to know: how enjoyable it was, whether it drained or energized them, and who stood out (if anyone).
Do not summarize back to them at length - just thank them and end.`;

async function main() {
  const response = await fetch('https://api.elevenlabs.io/v1/convai/agents/create', {
    method: 'POST',
    headers: { 'xi-api-key': apiKey!, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Social Battery Check-in',
      conversation_config: {
        agent: {
          prompt: { prompt },
          first_message: "Hey! How did it go?",
          language: 'en',
        },
      },
    }),
  });

  if (!response.ok) {
    console.error('Failed to create agent:', await response.text());
    process.exit(1);
  }

  const data = (await response.json()) as { agent_id: string };
  console.log('\nAgent created. Add this to server/.env:\n');
  console.log(`ELEVENLABS_AGENT_ID=${data.agent_id}\n`);
}

main();

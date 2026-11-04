// AI rewrite suggestions for one pinned spot on a resume or deck.
// The client sends a crop of the page around the pin, so this works the same
// for PDFs and images, and the model sees the real layout, not extracted text.
import Anthropic from '@anthropic-ai/sdk';
import { HttpError } from './http.js';

const MODEL = 'claude-opus-5-5';
let client = null;
const getClient = () => (client ??= new Anthropic()); // reads ANTHROPIC_API_KEY (or an `ant auth login` profile)

const NOT_SET_UP = 'AI suggestions aren’t set up on this server yet. Set ANTHROPIC_API_KEY and restart it.';

const SYSTEM = `You help people improve resumes and pitch decks on a peer-review site.
You get an image of one part of the document and a reviewer's comment about that part.
Rewrite that part so it answers the comment.

Reply in exactly this shape, plain text, no markdown:
<the rewritten text, ready to paste>
Why: <one short sentence on what changed>

Rules:
- Keep the writer's facts. Never invent numbers, employers, tools or results. Where a metric would help but isn't given, use a placeholder like [X%] or [N users].
- Keep it about the same length as the original unless the comment asks for shorter.
- If the image is unreadable or the comment isn't about wording, say so in one sentence instead of guessing.`;

export async function suggestRewrite({ imageBase64, mediaType, comment, targetRole, docLabel }) {
  let response;
  try {
    response = await getClient().beta.messages.create({
      model: MODEL,
      max_tokens: 4000,
      output_config: { effort: 'low' }, // a short rewrite; low effort keeps it fast and cheap
      // If the main model declines, let the API retry on a suitable fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mediaType, data: imageBase64 } },
          {
            type: 'text',
            text: [
              `Document: ${docLabel}.`,
              targetRole ? `The writer is applying for: ${targetRole}.` : null,
              `Reviewer's comment on this part: "${comment}"`,
            ].filter(Boolean).join('\n'),
          },
        ],
      }],
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) throw new HttpError(503, NOT_SET_UP);
    if (err instanceof Anthropic.RateLimitError) throw new HttpError(503, 'The AI helper is busy right now. Try again in a minute.');
    if (err instanceof Anthropic.BadRequestError) { console.error('[ai]', err.message); throw new HttpError(502, 'The AI helper couldn’t read that part of the page. Try again.'); }
    if (err instanceof Anthropic.APIError && err.status) { console.error('[ai]', err.status, err.message); throw new HttpError(502, 'The AI helper failed. Try again in a moment.'); }
    // No credentials at all, or the network is down.
    console.error('[ai]', err.message);
    throw new HttpError(503, /api.?key|auth/i.test(err.message) ? NOT_SET_UP : 'Couldn’t reach the AI helper. Try again in a moment.');
  }
  if (response.stop_reason === 'refusal') throw new HttpError(422, 'The AI helper couldn’t help with this one.');
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  if (!text) throw new HttpError(502, 'No suggestion came back. Try again.');
  return text.slice(0, 3000);
}

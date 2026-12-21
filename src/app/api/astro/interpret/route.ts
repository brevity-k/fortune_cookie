import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { isAllowedOrigin, parseJsonBody, getClientIp } from '@/lib/api-utils';
import { extractJsonObject } from '@/lib/json-utils';
import { buildInterpretationPrompt } from '@/lib/astro/prompts';
import { astroAIRatelimit } from '@/lib/rate-limit';

export async function POST(req: NextRequest) {
  try {
    if (!isAllowedOrigin(req)) {
      return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
    }

    // Rate limiting
    const ip = getClientIp(req);
    const { success } = await astroAIRatelimit.limit(ip);
    if (!success) {
      return NextResponse.json(
        { error: 'Too many requests. Please try again later.' },
        { status: 429 }
      );
    }

    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        { error: 'AI interpretation is not configured.' },
        { status: 503 }
      );
    }

    const body = await parseJsonBody(req);
    if (!body) return NextResponse.json({ error: 'Invalid or oversized request body.' }, { status: 400 });
    const { chart } = body;

    if (!chart?.planets || !chart?.ascendant) {
      return NextResponse.json(
        { error: 'Missing chart data.' },
        { status: 400 }
      );
    }

    const prompt = buildInterpretationPrompt(chart);

    const client = new Anthropic({ apiKey });
    const message = await client.messages.create({
      model: 'claude-sonnet-5-6',
      max_tokens: 4096,
      output_config: { effort: 'low' },
      system: prompt,
      messages: [{ role: 'user', content: 'Please provide my natal chart personality reading.' }],
    });

    const textBlock = message.content.find((b) => b.type === 'text');
    if (!textBlock || textBlock.type !== 'text') {
      return NextResponse.json({ error: 'No interpretation generated.' }, { status: 500 });
    }

    const parsed = extractJsonObject(textBlock.text);
    if (!parsed) {
      return NextResponse.json({ error: 'Failed to parse interpretation.' }, { status: 500 });
    }

    const { personality, emotions, communication, love, ambition, career, balance } = parsed;
    return NextResponse.json({ personality, emotions, communication, love, ambition, career, balance });
  } catch (error) {
    console.error('Astro interpretation error:', error instanceof Error ? error.message : 'Unknown error');
    return NextResponse.json(
      { error: 'Failed to generate interpretation.' },
      { status: 500 }
    );
  }
}

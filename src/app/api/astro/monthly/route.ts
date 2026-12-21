import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { isAllowedOrigin, parseJsonBody } from '@/lib/api-utils';
import { extractJsonObject } from '@/lib/json-utils';
import { premiumAIRatelimit } from '@/lib/rate-limit';
import { requirePremium } from '@/lib/saju/require-premium';
import { getCurrentPlanetPositions } from '@/lib/astro/transits';
import { buildMonthlyForecastPrompt } from '@/lib/astro/prompts';
import { formatDegree } from '@/lib/astro/format';

export async function POST(req: NextRequest) {
  try {
    if (!isAllowedOrigin(req)) {
      return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
    }

    // Premium check (session cookie + live Stripe subscription)
    const payload = await requirePremium(req);
    if (payload instanceof NextResponse) return payload;

    const { success } = await premiumAIRatelimit.limit(payload.customerId);
    if (!success) {
      return NextResponse.json({ error: 'Daily AI limit reached. Please try again tomorrow.' }, { status: 429 });
    }

    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: 'AI service is not configured.' }, { status: 503 });
    }

    const body = await parseJsonBody(req);
    if (!body) return NextResponse.json({ error: 'Invalid or oversized request body.' }, { status: 400 });
    const { chart } = body;
    if (!chart?.planets || !chart?.ascendant) {
      return NextResponse.json({ error: 'Missing chart data.' }, { status: 400 });
    }

    // Get current transit positions for this month
    const transits = getCurrentPlanetPositions();
    const transitData = transits
      .map((t) => `${t.planet}: ${t.sign} ${formatDegree(t.degree)}${t.retrograde ? ' (retrograde)' : ''}`)
      .join('\n');

    const prompt = buildMonthlyForecastPrompt(chart, transitData);

    const client = new Anthropic({ apiKey });
    const message = await client.messages.create({
      model: 'claude-sonnet-5-6',
      max_tokens: 4096,
      output_config: { effort: 'low' },
      system: prompt,
      messages: [{ role: 'user', content: 'Please provide my monthly astrological forecast.' }],
    });

    const textBlock = message.content.find((b) => b.type === 'text');
    if (!textBlock || textBlock.type !== 'text') {
      return NextResponse.json({ error: 'No forecast generated.' }, { status: 500 });
    }

    const parsed = extractJsonObject(textBlock.text);
    if (!parsed) {
      return NextResponse.json({ error: 'Failed to parse forecast.' }, { status: 500 });
    }

    const { theme, career, love, health, keyDates, advice } = parsed;
    return NextResponse.json({ theme, career, love, health, keyDates, advice });
  } catch (error) {
    console.error('Monthly forecast error:', error instanceof Error ? error.message : 'Unknown error');
    return NextResponse.json({ error: 'Failed to generate monthly forecast.' }, { status: 500 });
  }
}

# AI Guru Multi-Agent Classroom

Version: `multi-agent-classroom-v1`

## Agents

1. PDF Reader — exact textbook paragraphs in order.
2. Pedagogy — one English teacher explanation per paragraph.
3. Visual — renderable diagram/chart selection.
4. Whiteboard — executable board commands.
5. English Voice — narration with `audio-playhead` timing.
6. Malayalam Teacher — faithful Malayalam teaching translation.
7. Visual Reuse — same `visualId` in Malayalam; no second diagram.
8. QA — order, grounding, synchronization and visual-reuse validation.

## Flow

`PDF paragraph → English explanation → English voice + whiteboard → diagram/chart → Malayalam translation → same whiteboard + same diagram/chart → next paragraph`

PDF Reader and Pedagogy run first. Visual, Whiteboard and English Voice run concurrently. Malayalam then translates the same explanation, Visual Reuse locks the visual identity, and QA approves the classroom contract.

The playback contract uses `timingMode: "audio-playhead"`; the whiteboard should reveal commands from actual audio playback position rather than an independent timer.

## Files

- `lib/multi-agent-classroom.ts`
- `app/api/classroom/multi-agent/route.ts`
- `tests/multi-agent-classroom.test.ts`

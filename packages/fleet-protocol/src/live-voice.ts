import { z } from "zod";

export const liveVoiceRequestSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("session") }),
  z.strictObject({
    action: z.literal("process"),
    text: z.string().trim().min(1).max(20_000),
  }),
]);
export type LiveVoiceRequest = z.infer<typeof liveVoiceRequestSchema>;
const socketUrl = z.url({ protocol: /^wss$/u }).max(16_384);
const socketProtocols = z.array(z.string().min(1).max(8192)).max(4);
export const liveVoiceSessionSchema = z.discriminatedUnion("provider", [
  z.strictObject({
    provider: z.literal("openai"),
    url: socketUrl,
    protocols: socketProtocols,
    expiresAt: z.number().int().positive(),
    sampleRate: z.literal(24000),
  }),
  z.strictObject({
    provider: z.literal("google"),
    url: socketUrl,
    protocols: socketProtocols,
    expiresAt: z.number().int().positive(),
    sampleRate: z.literal(16000),
    setup: z.record(z.string(), z.unknown()),
  }),
]);
export type LiveVoiceSession = z.infer<typeof liveVoiceSessionSchema>;

import { withSerializableTransaction } from "../utils";

// Reserve before contacting the provider. Timeouts can still incur costs.
// A unique per-user row is rolled forward at UTC midnight.
export async function reserveGeminiRequest(userId: string, now = new Date(), limit = Number(process.env.GEMINI_DAILY_REQUESTS ?? 50)) {
  if (!userId || !Number.isSafeInteger(limit) || limit < 1) return false;
  const key = "gemini.daily." + userId;
  const day = now.toISOString().slice(0, 10);
  return withSerializableTransaction(async tx => {
    const row = await tx.systemSetting.upsert({
      where: { key }, create: { key, value: JSON.stringify({ day, count: 0 }) }, update: { updatedAt: now }
    });
    const previous = JSON.parse(row.value);
    if (!Number.isSafeInteger(previous.count) || previous.count < 0 || day < previous.day) return false;
    const count = previous.day === day ? previous.count : 0;
    if (count >= limit) return false;
    await tx.systemSetting.update({ where: { key }, data: { value: JSON.stringify({ day, count: count + 1 }) } });
    return true;
  });
}

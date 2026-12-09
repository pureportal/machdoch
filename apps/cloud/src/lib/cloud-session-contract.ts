import { z } from "zod";
import { cloudId } from "./cloud-contract";

export const sessionAccountSchema = z.strictObject({
  organizationId: cloudId,
  userId: cloudId,
});
export type SessionAccount = z.infer<typeof sessionAccountSchema>;

type StepUpHandler = (methods: unknown) => Promise<boolean>;

let stepUpHandler: StepUpHandler | null = null;

export function handleStepUp(handler: StepUpHandler | null): void {
  stepUpHandler = handler;
}

export function stepUpMethods(status: number, body: unknown): unknown {
  return status === 403 &&
    body &&
    typeof body === "object" &&
    "error" in body &&
    body.error === "step_up_required" &&
    "methods" in body
    ? body.methods
    : undefined;
}

export async function confirmStepUp(methods: unknown): Promise<boolean> {
  return stepUpHandler ? stepUpHandler(methods) : false;
}

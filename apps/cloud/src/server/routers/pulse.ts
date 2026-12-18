import { implement } from "@orpc/server";
import { guard, setLocation, type ApiContext } from "@pureportal/api";
import { pulseContract } from "../../contract/pulse";
import type { CloudRuntime } from "../cloud/runtime";
import { cloudActorOf, cloudErrors, commandKey } from "../pureportal/context";
import { pageOfList } from "../pureportal/entities";

export function pulseRouter(runtime: CloudRuntime) {
  const api = implement(pulseContract)
    .$context<ApiContext>()
    .use(guard)
    .use(cloudErrors);
  const pulse = runtime.pulse.writer;
  return implement(pulseContract)
    .$context<ApiContext>()
    .router({
      getInstructions: api.getInstructions.handler(({ context }) =>
        pulse.instructions(cloudActorOf(context)),
      ),
      updateInstructions: api.updateInstructions.handler(({ input, context }) =>
        pulse.setInstructions(cloudActorOf(context), input.instructions),
      ),
      listJobs: api.listJobs.handler(async ({ input, context }) =>
        pageOfList(await pulse.jobs(cloudActorOf(context)), input),
      ),
      getJob: api.getJob.handler(({ input, context }) =>
        pulse.job(cloudActorOf(context), input.jobId),
      ),
      startJob: api.startJob.handler(async ({ input, context }) => {
        const job = await pulse.start(
          cloudActorOf(context),
          commandKey(context),
          input,
        );
        setLocation(context, `/api/v1/pulse-jobs/${job.id}`);
        return job;
      }),
    });
}

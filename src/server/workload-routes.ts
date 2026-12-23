import {
  WorkloadError,
  type WorkloadErrorCode,
  type WorkloadService
} from "../core/workload-service.js";

const statusCodes: Record<WorkloadErrorCode, number> = {
  invalid_request: 400,
  not_found: 404,
  already_running: 409,
  already_recorded: 409,
  session_missing: 404,
  no_usage: 422
};

type RouteResult = { status: number; body: unknown };

// Returns undefined when no workload route matches.
export async function handleWorkloadRequest(
  service: WorkloadService,
  method: string,
  url: URL,
  readBody: () => Promise<unknown>
): Promise<RouteResult | undefined> {
  const [, , , resource, idText, action] = url.pathname.split("/");
  const id = Number(idText);
  const route = `${method} ${[resource, idText && ":id", action].filter(Boolean).join("/")}`;
  const listed = () => ({ status: 200, body: { workloads: service.list() } });

  try {
    switch (route) {
      case "GET ":
        return listed();
      case "GET sessions": {
        const since = new Date(url.searchParams.get("since") ?? "");
        return {
          status: 200,
          body: {
            sessions: await service.listSessions(
              Number.isNaN(since.getTime()) ? undefined : since
            )
          }
        };
      }
      case "POST measure": {
        const body = await readFields(readBody);
        const runId = typeof body.runId === "number" ? body.runId : undefined;
        return {
          status: 200,
          body: { tokens: await service.measure(body.sessions, runId) }
        };
      }
      case "POST start":
        await service.start((await readFields(readBody)).name);
        return listed();
      case "POST record": {
        const body = await readFields(readBody);
        await service.recordSessions(body.name, body.sessions);
        return listed();
      }
      case "POST runs/:id/stop":
        await service.stop(id);
        return listed();
      case "POST runs/:id/record":
        await service.recordRun(id, (await readFields(readBody)).sessions);
        return listed();
      case "DELETE runs/:id":
        service.deleteRun(id);
        return listed();
      case "DELETE items/:id":
        service.deleteWorkload(id);
        return listed();
      default:
        return undefined;
    }
  } catch (error) {
    if (error instanceof WorkloadError) {
      return {
        status: statusCodes[error.code],
        body: { code: error.code, error: error.message }
      };
    }

    throw error;
  }
}

async function readFields(
  readBody: () => Promise<unknown>
): Promise<Record<string, unknown>> {
  const body = await readBody();

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new WorkloadError("invalid_request", "Request body must be a JSON object.");
  }

  return body as Record<string, unknown>;
}

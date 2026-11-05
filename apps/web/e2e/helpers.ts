// Shared diagnostics for the register step.
//
// The register step flakes on cold CI runners: the post-register readiness
// expect times out even at 60s, always on a later register in a file, with
// the test's own assertions never running. The CI job log shows the API
// alive with no errors, so the next failure needs to say exactly where the
// app was stuck: whether POST /auth/register answered at all (and with what
// status), what URL the page was on, and what text it showed (e.g. an error
// banner). console.log from a test lands in the job log, which is the only
// failure evidence we can reliably read from CI.
//
// Only the status is recorded for the register response, never the body:
// the response can carry a session token.
export function collectRegisterResponses(page: any): { status: number }[] {
  const seen: { status: number }[] = [];
  page.on("response", (res: any) => {
    try {
      if (res.request().method() === "POST" && res.url().includes("/auth/register")) {
        seen.push({ status: res.status() });
      }
    } catch {
      // A listener must never fail the test.
    }
  });
  return seen;
}

export async function dumpRegisterDiag(page: any, responses: { status: number }[]) {
  let url = "<unknown>";
  let text = "<unreadable>";
  try {
    url = page.url();
  } catch {
    // Ignore: the page may already be closed.
  }
  try {
    text = (await page.locator("body").innerText()).slice(0, 1200);
  } catch {
    // Ignore: the page may already be closed.
  }
  console.log(
    `[REGISTER-DIAG] url=${url} registerResponses=${JSON.stringify(responses)} pageText=${JSON.stringify(text)}`,
  );
}

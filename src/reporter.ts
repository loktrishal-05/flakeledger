// Only terminal test events belong on stdout, never fixture logs or diagnostics.
interface ReporterEvent {
  type: string;
  data: {
    name: string;
    skip?: boolean | string;
    todo?: boolean | string;
    details: { error?: Error & { failureType?: string } };
  };
}

export default async function* reporter(events: AsyncIterable<ReporterEvent>) {
  for await (const { type, data } of events) {
    if (type !== 'test:pass' && type !== 'test:fail') continue;
    const error = data.details.error;
    // Skips and harness failures are not evidence of a completed assertion.
    const fileMode = process.env.FLAKELEDGER_FILE_MODE === '1';
    const skipped = Boolean(data.skip || data.todo);
    if (skipped && !fileMode) continue;
    const suiteFailure = fileMode && error?.failureType === 'subtestsFailed';
    if (suiteFailure) continue; // The individual failures were reported separately.
    const harnessError = skipped || (type === 'test:fail' && error?.failureType !== 'testCodeFailure');
    yield JSON.stringify({
      name: data.name,
      outcome: type === 'test:pass' ? 'pass' : 'fail',
      message: error?.message ?? '',
      harnessError,
    }) + '\n';
  }
}

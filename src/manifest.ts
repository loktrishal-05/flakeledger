import inventory from '../fixture/MANIFEST.json' with { type: 'json' };

export interface ManifestEntry {
  testId: string;
  class: 'order' | 'timing' | 'random' | 'clock' | 'broken' | 'control';
  expectedVerdict: 'intermittent' | 'consistently_failing' | 'not_reproduced';
}

export function loadManifest(data: unknown = inventory): ManifestEntry[] {
  if (!Array.isArray(data) || !data.length) throw new Error('Expected a nonempty fixture manifest');
  const seen = new Set<string>();
  return data.map((entry) => {
    const { testId, class: kind, expectedVerdict } = entry ?? {};
    const match = typeof testId === 'string' &&
      /^fixture\/(flaky|stable)\/(order|timing|random|clock|broken|control)\.test\.ts#[^#\r\n]+$/.exec(testId);
    const directory = kind === 'broken' || kind === 'control' ? 'stable' : 'flaky';
    if (!match || match[1] !== directory || match[2] !== kind || seen.has(testId) ||
        !['intermittent', 'consistently_failing', 'not_reproduced'].includes(expectedVerdict)) {
      throw new Error('Invalid or duplicate fixture manifest entry');
    }
    seen.add(testId);
    return { testId, class: kind, expectedVerdict };
  });
}

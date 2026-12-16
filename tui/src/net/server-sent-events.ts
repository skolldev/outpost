export async function* eventData(
  chunks: AsyncIterable<string> | Iterable<string>,
): AsyncGenerator<readonly string[]> {
  let unfinishedLine = '';
  let data: string[] = [];
  for await (const chunk of chunks) {
    const lines = (unfinishedLine + chunk).split('\n');
    unfinishedLine = lines.pop() ?? '';
    const events: string[] = [];
    for (const line of lines.map((ended) => ended.replace(/\r$/, ''))) {
      if (line.startsWith('data:')) {
        data.push(line.slice('data:'.length).replace(/^ /, ''));
      } else if (line === '' && data.length) {
        events.push(data.join('\n'));
        data = [];
      }
    }
    if (events.length) {
      yield events;
    }
  }
}

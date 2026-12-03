/** 書き込みの列。同じ鍵の「読んで直して書く」を一つずつ通す。サーバーは一つのプロセスなのでメモリーで足りる。 */
const queues = new Map<string, Promise<unknown>>()

export async function serialize<T>(key: string, run: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve()
  const result = previous.catch(() => {}).then(run)
  queues.set(key, result)
  try {
    return await result
  } finally {
    if (queues.get(key) === result) queues.delete(key)
  }
}

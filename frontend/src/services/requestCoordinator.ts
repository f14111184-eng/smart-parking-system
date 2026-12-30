type Operation = (consumePending: () => void) => Promise<void>

export function createRequestCoordinator(refresh: () => Promise<void>, changed: () => void, delay = 35) {
  let active = false
  let pending = false
  let generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let coalesced = 0
  let followUps = 0

  function consumePending() {
    pending = false
    clearTimeout(timer)
    timer = undefined
  }
  function schedule() {
    if (active || !pending || timer !== undefined) return
    timer = setTimeout(() => {
      timer = undefined
      void run(refresh, true)
    }, delay)
  }
  async function run(operation: Operation, consume: boolean) {
    if (active) return
    const current = ++generation
    if (consume) consumePending()
    active = true
    changed()
    try {
      await operation(() => {
        if (generation === current) consumePending()
      })
    } finally {
      if (generation === current) {
        active = false
        if (pending) followUps++
        schedule()
        changed()
      }
    }
  }
  return {
    getState: () => ({ active, pending, generation, coalesced, followUps }),
    request() {
      if (pending) coalesced++
      pending = true
      schedule()
      changed()
    },
    run,
    cancel() {
      generation++
      active = false
      consumePending()
      changed()
    },
  }
}

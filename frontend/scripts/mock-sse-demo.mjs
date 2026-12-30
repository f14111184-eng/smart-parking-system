import { createInterface } from 'node:readline'
import { createMockSse } from './mock-sse.mjs'
import { createMockParkingServer } from './mock-parking-api.mjs'

let parking = 'normal'
let fee = 'F01'
const sse = createMockSse()
const server = createMockParkingServer({
  sse, selectScenario: () => parking, selectFeeScenario: () => fee,
})
function announce(name) {
  sse.write('event: ' + name + '\ndata: ' + JSON.stringify({ type: name }) + '\n\n')
}
const commands = {
  full() { parking = 'full'; announce('parking_updated') },
  recover() { parking = 'time-recovered'; announce('parking_updated') },
  fees() { fee = 'F03'; announce('fee_updated') },
  expired() { fee = 'F14'; announce('fee_updated') },
  disconnect() { sse.write('retry: 1500\n\n'); sse.disconnect() },
}
const input = createInterface({ input: process.stdin, output: process.stdout })
input.on('line', line => {
  const command = line.trim()
  if (!Object.hasOwn(commands, command)) {
    console.log('可用指令：full、recover、fees、expired、disconnect')
    return
  }
  commands[command]()
  console.log('已執行 Mock 情境', command)
})
input.once('close', () => {
  sse.disconnect()
  server.close()
  server.closeAllConnections()
})
process.once('SIGINT', () => input.close())
server.listen(8001, '127.0.0.1', () => {
  console.log('Mock SSE http://127.0.0.1:8001')
  console.log('可用指令：full、recover、fees、expired、disconnect')
})

// The helper's side of the scheduler's control protocol (`src/scheduler/control/protocol.ts`): one
// request, one answer, a JSON object a line over the scheduler's unix socket.

import Foundation

let controlProtocol = 1

/** How long the scheduler has to answer a request. */
private let answerSeconds = 15

/** One request over a new connection; the answer's value, or `nil` when no scheduler answered, or it
 *  refused. */
private func request(_ socketPath: String, _ line: Data) -> (connected: Bool, value: [String: Any]?) {
  let fd = socket(AF_UNIX, SOCK_STREAM, 0)
  guard fd >= 0 else { return (false, nil) }
  defer { close(fd) }
  var address = sockaddr_un()
  address.sun_family = sa_family_t(AF_UNIX)
  let path = Array(socketPath.utf8)
  guard path.count < MemoryLayout.size(ofValue: address.sun_path) else { return (false, nil) }
  withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: path) }
  var one: Int32 = 1
  setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &one, socklen_t(MemoryLayout<Int32>.size))
  var limit = timeval(tv_sec: answerSeconds, tv_usec: 0)
  setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &limit, socklen_t(MemoryLayout<timeval>.size))
  let connected = withUnsafePointer(to: &address) {
    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) == 0 }
  }
  guard connected else { return (false, nil) }
  let bytes = [UInt8](line)
  var sent = 0
  while sent < bytes.count {
    let count = bytes[sent...].withUnsafeBytes { write(fd, $0.baseAddress, $0.count) }
    if count <= 0 { return (false, nil) }
    sent += count
  }
  var answer = Data()
  var buffer = [UInt8](repeating: 0, count: 65536)
  while !answer.contains(10) {
    let count = read(fd, &buffer, buffer.count)
    // The scheduler went away before it answered: the next one is asked again.
    if count <= 0 { return (false, nil) }
    answer.append(contentsOf: buffer[0..<count])
  }
  let end = answer.firstIndex(of: 10) ?? answer.endIndex
  guard let response = try? JSONSerialization.jsonObject(with: answer[..<end]) as? [String: Any], response["ok"] as? Bool == true else { return (true, nil) }
  return (true, response["value"] as? [String: Any])
}

/** Call the scheduler, looking for it again for `patience` seconds while none answers: one that is
 *  restarting — an update, a crash — is back within them. */
func callScheduler(_ socketPath: String, _ method: String, _ params: [String: Any], patience: TimeInterval) -> [String: Any]? {
  let message: [String: Any] = ["protocol": controlProtocol, "id": UUID().uuidString, "method": method, "params": params]
  guard var line = try? JSONSerialization.data(withJSONObject: message) else { return nil }
  line.append(10)
  let deadline = Date().addingTimeInterval(patience)
  while true {
    let result = request(socketPath, line)
    if result.connected || Date() >= deadline { return result.value }
    Thread.sleep(forTimeInterval: 0.5)
  }
}

// Where the helper may run. It is meant for one place: the copy Runner's scheduler keeps in its state
// folder of an installed Pomade, stable or dev, under the account's own home — read from the account,
// not from `HOME`, which a test sets. Started from anywhere else (a build folder, a test's temporary
// user data) it ends before it touches notifications, so nothing is posted and macOS asks nobody for
// permission.

import Foundation

/** The home folder of the account the process runs as. */
func accountHome() -> String {
  guard let entry = getpwuid(getuid()), let dir = entry.pointee.pw_dir else { return "" }
  return String(cString: dir)
}

/** Whether `bundle` is the copy of an installed Runner. Case-insensitive, as the Mac's disk is. */
func isInstalledCopy(_ bundle: String, home: String) -> Bool {
  guard home.hasPrefix("/"), home != "/" else { return false }
  return ["Pomade", "pomade-dev"].contains { pomade in
    bundle.lowercased() == "\(home)/Library/Application Support/\(pomade)/app-state/pomade-runner/Runner.app".lowercased()
  }
}

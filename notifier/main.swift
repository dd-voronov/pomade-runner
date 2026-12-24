// Runner's notification helper: the small background app — no window, no Dock icon — that posts
// Runner's macOS notifications while Pomade is closed. macOS shows a notification, its name and its
// click only for an app, which the scheduler (a Node process) is not.
//
// The scheduler decides everything; the helper asks it what to do. Started, or opened again while it
// runs, it tells the scheduler the permission and the notifications shown (`notifier`) and gets its
// orders: ask for the permission, post, remove. It asks again once the person answered the
// permission question, minutes or days later, so what is posted is what still holds then. With
// nothing left to do it quits.
//
// A click starts it again. It tells the scheduler that posted the notification which item was clicked
// (`notificationClicked`): the socket is in the notification, so a dev and a stable Runner never answer
// each other's clicks. The scheduler opens Pomade at the item; the helper, which has the click's right
// to put an app in front, hands it to Pomade.

import AppKit
import UserNotifications

guard isInstalledCopy(Bundle.main.bundlePath, home: accountHome()) else {
  FileHandle.standardError.write(Data("Runner's notification helper runs only as an installed Runner's copy; nothing was posted.\n".utf8))
  exit(78)
}

/** How long it stays with nothing to do: a click that started it arrives right after the start. */
let idleSeconds = 5.0
/** How long it looks for a scheduler to take a report — and what matters more: a click, or what it
 *  posted, which the scheduler then takes back from Pomade's queue. One restarting is back by then. */
let reportPatience = 5.0
let clickPatience = 40.0
/** How long Pomade has to start before the helper stops waiting to put it in front. */
let pomadeSeconds = 90.0

/** The scheduler this copy belongs to: its socket is beside the copy, in Runner's state folder. */
let ownSocket = Bundle.main.bundleURL.deletingLastPathComponent().appendingPathComponent("scheduler.sock").path

final class Helper: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
  private let center = UNUserNotificationCenter.current()
  /** What is under way; the helper quits a while after it reaches 0. */
  private var busy = 0
  private var idleSince = Date()
  private var reporting = false
  private var reportAgain = false
  /** The permission is asked for once a start: macOS shows its question once. */
  private var asked = false

  func applicationWillFinishLaunching(_: Notification) {
    center.delegate = self
  }

  func applicationDidFinishLaunching(_: Notification) {
    report()
    Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
      if self.busy == 0, Date().timeIntervalSince(self.idleSince) >= idleSeconds { NSApp.terminate(nil) }
    }
  }

  func applicationShouldHandleReopen(_: NSApplication, hasVisibleWindows _: Bool) -> Bool {
    report()
    return false
  }

  private func begin() { busy += 1 }
  private func end() {
    busy -= 1
    idleSince = Date()
  }

  // --- Reports and orders, one at a time -----------------------------------------------------------

  private func report(posted: [[String: String]] = [], failed: [[String: String]] = []) {
    if reporting {
      reportAgain = true
      return
    }
    reporting = true
    begin()
    center.getNotificationSettings { settings in
      let permission: String
      switch settings.authorizationStatus {
      case .notDetermined: permission = "not-asked"
      case .denied: permission = "denied"
      default: permission = "allowed"
      }
      self.center.getDeliveredNotifications { delivered in
        let shown = delivered.compactMap { self.item(of: $0.request.content, from: ownSocket) }
        let params: [String: Any] = ["permission": permission, "shown": shown, "posted": posted, "failed": failed]
        let orders = callScheduler(ownSocket, "notifier", params, patience: posted.isEmpty ? reportPatience : clickPatience)
        DispatchQueue.main.async { self.follow(orders ?? [:]) }
      }
    }
  }

  private func item(of content: UNNotificationContent, from socket: String) -> String? {
    content.userInfo["socket"] as? String == socket ? content.userInfo["item"] as? String : nil
  }

  private func identifier(_ item: String) -> String { "\(ownSocket)|\(item)" }

  private func follow(_ orders: [String: Any]) {
    let remove = orders["remove"] as? [String] ?? []
    if !remove.isEmpty { center.removeDeliveredNotifications(withIdentifiers: remove.map(identifier)) }
    if orders["ask"] as? Bool == true, !asked {
      asked = true
      begin()
      center.requestAuthorization(options: [.alert, .sound]) { _, _ in
        DispatchQueue.main.async {
          self.report()
          self.end()
        }
      }
    }
    let post = (orders["post"] as? [[String: Any]] ?? []).compactMap { $0 as? [String: String] }
    guard !post.isEmpty else {
      reported()
      return
    }
    let group = DispatchGroup()
    var posted: [[String: String]] = []
    var failed: [[String: String]] = []
    for notice in post {
      guard let item = notice["item"], let key = notice["key"] else { continue }
      let content = UNMutableNotificationContent()
      content.title = notice["title"] ?? ""
      content.body = notice["body"] ?? ""
      content.userInfo = ["item": item, "socket": ownSocket]
      group.enter()
      center.add(UNNotificationRequest(identifier: identifier(item), content: content, trigger: nil)) { error in
        DispatchQueue.main.async {
          if let error { failed.append(["item": item, "key": key, "error": error.localizedDescription]) } else { posted.append(["item": item, "key": key]) }
          group.leave()
        }
      }
    }
    group.notify(queue: .main) {
      // What was posted is told first: a report asked for meanwhile is this one.
      self.reporting = false
      self.reportAgain = false
      self.end()
      self.report(posted: posted, failed: failed)
    }
  }

  private func reported() {
    reporting = false
    end()
    if reportAgain {
      reportAgain = false
      report()
    }
  }

  // --- Clicks --------------------------------------------------------------------------------------

  func userNotificationCenter(_: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
    let info = response.notification.request.content.userInfo
    guard let item = info["item"] as? String, let socket = info["socket"] as? String else { return done() }
    begin()
    DispatchQueue.global().async {
      let answer = callScheduler(socket, "notificationClicked", ["item": item], patience: clickPatience)
      DispatchQueue.main.async {
        self.raise(answer?["app"] as? String, until: Date().addingTimeInterval(pomadeSeconds)) {
          done()
          self.end()
        }
      }
    }
  }

  /** Put Pomade — the running app whose bundle or program is `app` — in front once it runs. */
  private func raise(_ app: String?, until deadline: Date, done: @escaping () -> Void) {
    guard let app, Date() < deadline else { return done() }
    let running = NSWorkspace.shared.runningApplications.first { $0.isFinishedLaunching && ($0.bundleURL?.path == app || $0.executableURL?.path == app) }
    guard let running else {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { self.raise(app, until: deadline, done: done) }
      return
    }
    NSApp.yieldActivation(to: running)
    running.activate(options: [.activateAllWindows])
    // The helper stays a moment, so the hand-over is through before it quits.
    DispatchQueue.main.asyncAfter(deadline: .now() + 1, execute: done)
  }

  func userNotificationCenter(_: UNUserNotificationCenter, willPresent _: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
    done([.banner, .list, .sound])
  }
}

let helper = Helper()
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
app.delegate = helper
app.run()

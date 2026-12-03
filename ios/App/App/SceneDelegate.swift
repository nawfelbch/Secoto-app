import UIKit
import Capacitor

// iOS 27 (03/12/2026) : une app qui n'adopte pas le cycle de vie par « scènes »
// est arrêtée dès son lancement (UIApplicationEvaluateRuntimeIssueForNoScene
// LifecycleAdoption). La fenêtre et le CAPBridgeViewController viennent du
// storyboard « Main » (UISceneStoryboardFile dans Info.plist) ; ce délégué
// transmet seulement à Capacitor les liens qui ouvrent l'app (schéma secoto://,
// liens universels), qu'iOS n'envoie plus à l'AppDelegate avec les scènes.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {

    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard scene is UIWindowScene else { return }
        // App lancée par un lien alors qu'elle était fermée.
        for context in connectionOptions.urlContexts {
            _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: context.url, options: [:])
        }
        for activity in connectionOptions.userActivities where activity.activityType == NSUserActivityTypeBrowsingWeb {
            _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, continue: activity, restorationHandler: { _ in })
        }
    }

    // Lien ouvert pendant que l'app tourne.
    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        for context in URLContexts {
            _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: context.url, options: [:])
        }
    }

    // Lien universel (https://app.secoto-transport.fr/...) pendant que l'app tourne.
    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
    }
}

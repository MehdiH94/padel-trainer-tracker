// APP_URL=https://... ./build-android.sh debug  builds an app that loads another server (e.g. the sandbox) for testing
const url = process.env.APP_URL || "https://padel-boost.net";
const host = new URL(url).hostname;
const config = {
  "appId": "net.padelboost.app",
  "appName": "Padel Boost",
  "webDir": "www",
  "server": {
    "url": url,
    "cleartext": false,
    "allowNavigation": [host],
    "errorPath": "offline.html"
  },
  "plugins": {
    "SplashScreen": {
      "launchShowDuration": 1200,
      "backgroundColor": "#111827",
      "showSpinner": false
    },
    "StatusBar": {
      "style": "DARK",
      "backgroundColor": "#111827"
    },
    "PushNotifications": {
      "presentationOptions": [
        "badge",
        "sound",
        "alert"
      ]
    }
  }
};
module.exports = config;

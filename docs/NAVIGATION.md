# Google Maps navigation

1. Open the app in its default official mode, or use [historical sample mode](http://127.0.0.1:5173/?source=sample) or [Mock mode](http://127.0.0.1:5173/?source=mock) for a demo. Follow the [startup instructions](../README.md#usage) if the app is not running.
2. Choose **開始導航** next to a parking lot in the ranking, on its detail card, or in its map popup.
3. On desktop, Google Maps opens in a new tab. On Android or iOS the device may open the Google Maps app or continue in the browser. When Google Maps cannot use device location, enter a starting point in Google Maps to preview directions. [Google Maps URL guide](https://developers.google.com/maps/documentation/urls/get-started)

The destination comes from the chosen parking lot. The link works with location disabled in Smart Parking and does not include the location obtained by Smart Parking. If the lot has no valid coordinates, the control displays **缺少有效座標**. Displayed parking distances remain straight-line distances.

Local and Mock parking lots use synthetic coordinates. Use them to verify the link and interface, without relying on the route for an actual trip.

## Interface previews

- [Desktop ranking and navigation](screenshots/navigation-desktop.png)
- [Android-sized map popup](screenshots/navigation-android.png)
- [iOS-sized map popup](screenshots/navigation-ios.png)

Windows Edge verification opened Google Maps with location both disabled and simulated. The same browser verified six destinations at desktop, Android, and iOS viewport sizes, and checked that mock SSE still reordered the list after opening navigation. The mobile captures use browser emulation. Native app handoff on physical Android and iOS devices has not been tested.

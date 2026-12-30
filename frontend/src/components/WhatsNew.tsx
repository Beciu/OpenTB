import { useState } from 'react';
import { useSettings } from '../store';
import { useBackCloses } from '../lib/backCloses';
import { useLocale, useT } from '../lib/i18n';
import { compareVersions } from '../lib/androidApp';
import { useIsAdmin } from '../lib/admin';
import { useApkUpdate } from '../lib/apkUpdate';

// What changed since the last version, shown once after an update, in
// the app and in the browser alike. One tap on the button puts it away
// for good; the next list (a new CHANGES_ID) shows again. A device seeing
// OpenTB for the first time skips it: nothing changed for it.
//
// A new version goes on top of RELEASES with its own list. Changes pushed
// later under the same version are added to it with `added` (1 for the
// first such push, 2 for the next…): they make the card show again, sit at
// the top, and stand out in their own colour wherever this device had seen
// that version's earlier list. A device that missed several versions gets
// all of them in one card, newest first, each under its version.
//
// In the Android app it waits while a newer APK is there to install
// (lib/apkUpdate), and opens once that runs.
//
// `admin: true` marks a change only administrators notice: the card after
// an update shows it to admin devices only; Settings > Changelog lists it
// for everyone, tagged "For administrators".
const SEEN_KEY = 'opentb-whats-new-seen';

type Change = { icon: Icon; text: string; added?: number; admin?: true };
type Icon = 'stop' | 'clock' | 'snow' | 'bus' | 'pin' | 'phone' | 'bell';
// `date`: the day the version came out. `before`: the work before the
// first numbered version, headed "Before version x".
type Release = { version: string; date: string; before?: boolean; changes: Change[] };

// English is the key; the Romanian is in lib/i18n.
const RELEASES: Release[] = [
{ version: '0.6.5', date: '2026-12-25', changes: [
  { icon: 'bus', added: 3, text: 'The coloured line that runs along the route on a line’s page now moves more smoothly.' },
  { icon: 'bus', added: 2, text: 'Fixed: on a line’s page, the coloured line that runs along the route was dark and hard to see. It is bright again.' },
  { icon: 'phone', added: 2, text: 'Tap the OpenTB logo, on the map or on a line’s page, to open the guide to what OpenTB can do.' },
  { icon: 'bus', added: 1, text: 'Fixed: when several vehicles wait at the end of their line, the stop now shows each one on its own card, with the time it is due to leave. That trip no longer appears a second time in the list. Vehicles coming in to the end of their line show an arrival time again.' },
  { icon: 'pin', text: 'The app is faster, especially on phones. It starts sooner, busy stops show their first lines sooner, and Map and Lines don’t load again when you come back to them. The falling snow also takes less work.' },
  { icon: 'phone', text: 'In the Android app, a slim bar above the tabs tells you when there is an update. Tap Update to install it, or Later to be asked again tomorrow.' },
  { icon: 'phone', text: 'In the Android app, this list of changes now opens after you install the update. Before, it could open while you still had the old version.' },
  { icon: 'phone', text: 'In the Android app, an update that stopped halfway, or that you cancelled, picks up where it left off.' },
]},
{ version: '0.6.4', date: '2026-12-24', changes: [
  { icon: 'bus', text: 'Between two updates, live vehicles now drive along their line. Before, they slid for a second and then stood still. To get the old movement back, open Settings, Map and choose Glide under Smooth vehicle movement.' },
  { icon: 'bus', admin: true, text: 'After 20 minutes of use, OpenTB asks people who used it before this update to rate the new vehicle movement from 1 to 5. Admins are not asked. The scores are in Settings, Vehicle movement ratings.' },
  { icon: 'stop', text: 'Stops with many lines open faster the first time each day. Until now, OpenTB waited for the timetable of every line before it showed the stop.' },
  { icon: 'clock', text: 'Fixed: with a stop open, the times and the map could stand still for a few seconds after the green bar ran out. They now change every 10 seconds, just as the bar runs out.' },
  { icon: 'clock', text: 'Fixed: at stops where a line both starts and ends, such as Piața Unirii 2 for night lines, the line could show twice with the same destination. One of the two had the times for the other direction.' },
  { icon: 'bus', text: 'The wheelchair sign now shows as soon as an accessible vehicle appears. Before, OpenTB worked it out from arrival times, so some vehicles had no sign at first.' },
  { icon: 'phone', text: 'The AC and heating tab’s address now ends in /report. Old links still work.' },
  { icon: 'bus', text: 'When info.stb is slow to accept a connection, OpenTB now waits longer for it, so live vehicles drop out less often.' },
]},
{ version: '0.6.3', date: '2026-12-21', changes: [
  { icon: 'bus', text: 'Live vehicles were missing from the map most of the time, because info.stb refused most of OpenTB’s requests. They show again now.' },
  { icon: 'phone', text: 'In the Android app, OpenTB can remember how you buy SMS tickets. Hold Send or Messages app, tick “Remember this option”, then tap the option. After that, a tap on a code does it straight away. To be asked again, tap “Ask me first each time” in Buy by SMS.' },
]},
{ version: '0.6.2', date: '2026-12-20', changes: [
  { icon: 'snow', text: 'Until the end of January, light snow falls over the app. Shake your phone for a snow globe. You can turn the snow off in Settings, Appearance.' },
  { icon: 'phone', text: 'A new device now needs an invite from one of the server’s admins: a code, or a link with the code in it. Devices that already use the server keep working.' },
  { icon: 'phone', text: 'An admin can ask for a new name for your device, with a message. Until you give one, OpenTB shows only that message.' },
  { icon: 'bus', added: 1, text: 'A vehicle waiting at the end of its line now stays on the stop’s map, where it stands. One coming in to the end of its line gets an arrival time too.' },
  { icon: 'bus', text: 'The map’s search finds vehicles too. Type the number painted on a vehicle, and its line opens with the vehicle on the map.' },
] },
{ version: '0.6.1', date: '2026-12-10', changes: [
  { icon: 'clock', added: 1, text: 'Fixed: from about 1 pm until late evening, stops showed only the vehicles tracked live, without the times from the timetable. STB’s site now sends only part of each day’s timetable, so OpenTB fills in the missing hours from STB’s own timetable data.' },
  { icon: 'phone', admin: true, text: 'One passkey is enough. On a computer, sign in with the passkey on your phone: choose the phone in the window that opens, then confirm on the phone.' },
  { icon: 'phone', admin: true, text: 'OpenTB now accepts admin changes only from its own page, port included, so other apps at the same server address cannot pose as it. If you run your own server, pass the port on to OpenTB (nginx: proxy_set_header Host $http_host;).' },
  { icon: 'snow', text: 'Fixed: in Firefox, the list of AC or heating reports could open too high, with its title cut off and the tab bar showing below it.' },
] },
{ version: '0.6.0', date: '2026-12-10', changes: [
  { icon: 'pin', text: 'Fixed: in simple mode, the map sometimes drew a straight line across the road, from a bus’s path to the stop on the other side. Each bus’s path now ends at the stop it really comes to.' },
  { icon: 'phone', admin: true, text: 'Admins now sign in with a passkey: your fingerprint, face or phone screen lock. There is no password. Passkeys work at the server’s https address.' },
  { icon: 'phone', admin: true, text: 'A device without your passkey can still sign in. It shows a number, and you pick that number in Settings → Admins on a device where you are signed in.' },
  { icon: 'phone', admin: true, text: 'Being on the server’s home network no longer makes a device an admin. Devices that were admins before stay signed in for 14 days, so add a passkey before then. If you lose access, the README explains how to get a one-time owner code at the server.' },
  { icon: 'phone', admin: true, text: 'The owner adds a new admin with an invite link that works once, for one day. Approving a device, adding or removing an admin, and removing a passkey ask for your fingerprint again.' },
] },
{ version: '0.5.5', date: '2026-12-08', changes: [
  { icon: 'bus', text: 'Fixed: at the first stops of a line, vehicles still coming back from the other end showed as arriving in 0 to 2 minutes, even when they were kilometres away. They now show when they can really arrive.' },
  { icon: 'clock', text: 'The times OpenTB works out itself, for vehicles STB gives no time for, now use the running times from STB’s own timetable data, so they are closer to when the vehicle really comes.' },
  { icon: 'bus', text: 'The wheelchair sign now shows for each vehicle that has a low floor or a ramp, not for every vehicle of a line. It also shows when the vehicle positions come from the backup source.' },
  { icon: 'stop', text: 'The bus, tram and trolleybus filters at a stop now slide into place smoothly, without the small wobble at the end.' },
  { icon: 'clock', admin: true, text: 'For people who run their own OpenTB server: the Kubernetes setup is now a Helm chart that reads the same .env file as Docker. The README explains how to install and update it.' },
] },
{ version: '0.5.4', date: '2026-12-05', changes: [
  { icon: 'bell', added: 1, text: 'Fixed: line disruption marks, the alerts on a line’s page and disruption notifications work again. STB’s alerts no longer list the lines they affect, so OpenTB now reads the lines from the alert text.' },
  { icon: 'bell', added: 1, text: 'A disruption STB has said nothing more about for 36 hours no longer shows on its lines. The alert itself stays in Alerts.' },
  { icon: 'pin', text: 'Your location shows faster when you open OpenTB and stays ready when you switch tabs or lines. A rough first position shows as a circle until the GPS finds you exactly.' },
  { icon: 'pin', text: 'With battery saver on, the GPS stops as soon as you leave the map or a line, to save battery. In the Android app this follows the phone’s battery saver; in a browser, a battery under 20% that isn’t charging counts as battery saver.' },
  { icon: 'pin', text: 'Fixed: on a line page, the location button did nothing after you had moved the map.' },
  { icon: 'bus', text: 'A vehicle you tap on the map keeps its size, marked by its gold frame, so a long tram no longer covers the streets and stops around it.' },
  { icon: 'stop', text: 'Fixed: a vehicle that had just turned round at the end of its line could drop off a stop’s arrivals for a few minutes.' },
  { icon: 'bus', text: 'On the map, the dashed path of a vehicle that first finishes its trip the other way has a slightly different colour from the line’s solid path.' },
  { icon: 'clock', admin: true, text: 'The STB fleet list in the public data repository is now written once a week, as it stood at the end of the week, like the other weekly files. Files already published stay as they are.' },
] },
{ version: '0.5.3', date: '2026-11-30', changes: [
  { icon: 'bus', text: 'When STB stops sending a line’s live positions, the line page shows its vehicles from mo-bi.ro instead, and says so.' },
  { icon: 'bell', text: 'Alerts stay on screen when STB’s alerts feed stops answering for a while.' },
  { icon: 'bell', text: 'Tapping a notification opens the stop or line it is about. A repeated notification makes a sound again.' },
  { icon: 'clock', text: 'Times are correct on the days the clocks change.' },
  { icon: 'snow', text: 'Heating reports are now published every week next to the AC reports, in OpenTB’s public data.' },
  { icon: 'phone', text: 'Fixed 60 bugs, including one that could close OpenTB, added to the home screen, right after it opened.' },
] },
{ version: '0.5.2', date: '2026-11-24', changes: [
  { icon: 'pin', text: 'Simple mode has a map. It opens on the streets around you: tap a stop to see when the buses come. On a stop, “See the buses on the map” shows where the next buses are now.' },
  { icon: 'clock', text: 'Simple mode: a green dot next to a time means we see where the vehicle is now. No dot means the time comes from the timetable. A note under the times explains this.' },
  { icon: 'snow', text: 'The same answer sent twice about the same vehicle on the same day now counts once. To change your answer, send the other one.' },
  { icon: 'snow', text: 'Other OpenTB servers that already count for AC reports now count for heating reports too, without a new 48-hour wait.' },
  { icon: 'bus', text: 'The vehicle card shows clear messages instead of error codes when a report can’t be sent.' },
  { icon: 'clock', admin: true, text: 'The info.stb limits page loads much faster and shows when a change is still loading.' },
] },
{ version: '0.5.1', date: '2026-11-22', changes: [
  { icon: 'snow', text: 'When it is cold outside, the AC tab becomes the Heating tab. Report whether a vehicle’s heating works, the same way as the AC. Heating and AC reports are kept apart.' },
  { icon: 'bus', text: 'You can now add the registration plate of any vehicle, not only one coming to your stop. Search by vehicle number, line, type or model: the other fields fill themselves in when only one answer fits. Open it from a vehicle card with no plate (“Add it”) or from the Heating tab.' },
  { icon: 'bus', text: 'A new plate shows for everyone once two people in different places send it.' },
  { icon: 'clock', text: 'Arrival times now show one minute less, so a vehicle about a minute away shows 0 min. “Now” still means it is at the stop.' },
  { icon: 'phone', text: 'Fixed 18 vulnerabilities, added 12 improvements and 3 bug fixes.' },
  { icon: 'bell', admin: true, text: 'OpenTB now asks before it replaces an admin key already on this device.' },
] },
{ version: '0.5.0', date: '2026-11-16', changes: [
  { icon: 'bus', text: 'The vehicle card now shows the vehicle’s registration plate, when it is known.' },
  { icon: 'bus', text: 'Vehicles that will reach your stop after turning around at the end of the line are now marked on the map with a dashed line. The dashes adjust to the zoom level, so the route stays easy to follow.' },
  { icon: 'pin', text: 'The map finds your location faster when OpenTB opens. If you have already opened a stop or moved the map, it no longer jumps to your location when it is found.' },
  { icon: 'stop', text: 'Metro station icons now show the line colours in the same order as the station signs.' },
  { icon: 'pin', text: 'A new setting in Settings › Map lets you choose how far you need to zoom in before other stops reappear while a stop is open.' },
  { icon: 'snow', admin: true, text: 'Administrators can remove incorrect AC reports and pause reporting from a device for a set time or permanently.' },
  { icon: 'phone', admin: true, text: 'Administrators have a new page in Settings that shows whether each data source is responding.' },
  { icon: 'snow', admin: true, text: 'Administrators can see how many servers share AC reports right now, and can ask the server owner to turn sharing on.' },
] },
{ version: '0.4.11', date: '2026-11-14', changes: [
  { icon: 'bus', text: 'A vehicle still finishing the other direction now shows when it can reach your stop, marked “on its way back”. Timetable times that no vehicle on the road can make are greyed out.' },
  { icon: 'bus', text: 'We don’t know a vehicle’s plate? When it is about to reach your stop, you can type it in. Once two people send the same plate, everyone sees it.' },
  { icon: 'snow', text: 'AC tab: shorter texts, and two new counters: the other OpenTB servers sharing with this one, and the reports they sent.' },
  { icon: 'stop', text: 'The metro sign at Piața Unirii shows its lines in order: yellow M1, blue M2, red M3.' },
  { icon: 'bell', admin: true, text: 'For admins: in the info.stb log, follow one device with ✓ and pick the days you want to see. The box that turns on AC sharing shows on admin devices too.' },
] },
{ version: '0.4.10', date: '2026-11-13', changes: [
  { icon: 'stop', text: 'Stops on the map are a little smaller again, and they shrink as you zoom out. Stops with several colours no longer look like a “no entry” sign.' },
  { icon: 'pin', text: 'The light lines across the map are gone.' },
  { icon: 'phone', text: 'Simple mode: Back from a stop keeps what you typed and the stops near you. Searching Settings for “simple” finds it.' },
  { icon: 'bell', admin: true, text: 'For admins: when several devices share a name, you choose which of them get the message.' },
] },
{ version: '0.4.9', date: '2026-11-12', changes: [
  { icon: 'phone', text: 'Simple mode: big buttons and large text, to see quickly when your bus comes. Turn it on at the top of Settings.' },
  { icon: 'stop', text: 'Stops on the map are twice as big, so they are easier to tap.' },
  { icon: 'pin', text: 'The thin lines that crossed the map on some phones are gone.' },
  { icon: 'bell', admin: true, text: 'For admins: the message list shows each name once and sends to all its devices. Devices nobody uses are removed by themselves after 90 days of use. The info.stb log can leave out the devices you pick.' },
] },
{ version: '0.4.8', date: '2026-11-06', changes: [
  { icon: 'clock', text: 'A stop’s Timetable scrolls on phones again, and picking a line in it no longer closes the stop.' },
  { icon: 'bus', text: 'Tap anywhere on a vehicle’s card in the arrivals to see it up close in the middle of the map, on the Lines tab too.' },
  { icon: 'stop', text: 'At metro stations on several lines, the colours of the M sign sit in the same order as the line buttons around it.' },
  { icon: 'pin', text: 'With several stops open, the vehicle type buttons around them stay hidden.' },
  { icon: 'phone', text: 'The orange machine’s picture now shows where to hold the card: under the screen, just above the round reader.' },
  { icon: 'bell', admin: true, text: 'Send one device a message with a GIF or picture, by its name (Settings, for admins). It shows full screen the next time OpenTB opens there, with a notification if it has them on.' },
] },
{ version: '0.4.7', date: '2026-11-05', changes: [
  { icon: 'clock', text: 'A stop’s Timetable no longer closes by itself, and it looks like a line’s: the next departure first, then the day hour by hour. With several stops open, pick the stop at the top.' },
  { icon: 'pin', text: 'Several stops open: “Show on map” on a card shows only that stop, its lines and vehicles. Press it again to see all the stops.' },
  { icon: 'bus', text: 'Tap a vehicle’s picture in the arrivals to see it up close on the map.' },
  { icon: 'stop', text: 'Saved groups of stops no longer show as a star on the map; open them from the favourites button.' },
  { icon: 'stop', text: 'The vehicle type buttons around a selected stop are back where they were.' },
] },
{ version: '0.4.6', date: '2026-11-05', changes: [
  { icon: 'phone', text: 'The first time OpenTB opens, the device name box is empty, with nothing suggested or filled in: type a name, then save.' },
] },
{ version: '0.4.5', date: '2026-11-05', changes: [
  { icon: 'bus', text: 'Near the start of a line, the next scheduled time tells you when a bus, tram or trolleybus is already waiting at the terminus. It turns live as soon as it leaves.' },
  { icon: 'phone', text: 'Every panel with a pull tab works the same way: drag it up for full screen, down to fold it, tap the tab to open it again. On the Lines tab, tapping the map folds the panel instead of closing it.' },
  { icon: 'pin', text: 'With several stops open, the map zooms to show all of them and their vehicles, and back in when you close some.' },
  { icon: 'stop', text: 'Several stops open: their cards sit together at the top, each with its own colour and letter, also worn by the band over its arrivals and by its tag on the map.' },
  { icon: 'clock', text: 'A Timetable button on every stop: today’s times of all its lines, or of one line at a time.' },
  { icon: 'pin', text: 'Metro lines wear the colours of Metrorex’s own map, everywhere in the app.' },
  { icon: 'bus', text: 'Buses, trams and trolleybuses whose model isn’t known are drawn with STB’s own pictures instead of OpenTB’s red and beige ones.' },
  { icon: 'pin', text: 'On a line page, All draws the first direction in green and the second in light blue.' },
  { icon: 'pin', text: 'The map no longer turns grey at its closest zoom. A stop’s vehicle-type buttons are smaller when the map is zoomed out, and each comes out of its own coloured part of the stop (left to right at metro stations).' },
  { icon: 'clock', text: 'The guide has new pictures and tips (favourites, times past midnight, the SMS ticket timer, full-screen arrivals), and the Romanian texts are simpler.' },
  { icon: 'bus', text: 'Servers keep the live positions of the lines people opened for 24 hours, then delete them, so reports like “the bus came early” can be checked.' },
] },
{ version: '0.4.4', date: '2026-11-03', changes: [
  { icon: 'clock', text: "Weekly fleet and AC files: plain letters only (no diacritics), other companies' buses (STV, STCM, Regio Serv) listed with their operator, and a copy of every week in a public GitHub repository, OpenTB-db." },
  { icon: 'phone', text: 'The Android app downloads now live in their own repository, OpenTB-APK.' },
] },
{ version: '0.4.3', date: '2026-11-02', changes: [
  { icon: 'bus', text: 'Servers check the two live sources less often and wait while someone is using the app, so your live times always come first.' },
] },
{ version: '0.4.2', date: '2026-10-31', changes: [
  { icon: 'bus', text: 'Servers keep watch of both live sources (info.stb and mo-bi) and note each time one goes quiet and whether the other kept showing vehicles, to learn if mo-bi can stand in when info.stb is down.' },
] },
{ version: '0.4.1', date: '2026-10-29', changes: [
  { icon: 'bus', text: 'Servers update themselves: every night they get the newest OpenTB from GitHub and restart on it, with nothing to build.' },
] },
{ version: '0.4.0', date: '2026-10-28', changes: [
  { icon: 'phone', text: 'Settings are tidier: map options all in Map, your device’s name in This device, feedback on its own page, one Language choice (Auto, English or Română), and bigger text and switches.' },
  { icon: 'clock', text: 'A Changelog in Settings lists every change since the first version.' },
  { icon: 'bus', text: 'After a power cut, the server checks OpenTB can reach STB and restarts it by itself if not, so live times come back on their own.' },
  { icon: 'phone', text: 'In the app: the home-screen icon is no longer cut off at the edges.' },
  { icon: 'clock', admin: true, text: 'Admins: link codes last a month and stay listed in Settings → Admins, with the time left or who used each and on which device (APK or PWA); any code can be deleted.' },
] },
{ version: '0.3.0', date: '2026-10-26', changes: [
  { icon: 'phone', admin: true, text: 'Admins sign in once on each of their devices and keep the admin pages anywhere, at home or on mobile data. The app and the phone’s browser link to each other by themselves, and every device says whether it uses the app (APK) or the browser (PWA).' },
  { icon: 'clock', text: 'What’s new lists everything you missed, version by version, when you skipped updates.' },
  { icon: 'pin', text: 'Fixed: stopping the map mid-flight (with a finger or the locate button) no longer leaves the vehicles’ routes drawn in the wrong place, folding the arrivals zooms in on the stop and its vehicles when there’s room, and the locate button keeps the map on you.' },
  { icon: 'phone', text: 'Fixed: on phones, Settings no longer squeeze a setting’s text into a narrow column next to a wide control such as the theme picker: the control goes under the text.' },
  { icon: 'phone', text: 'App logo: in the Android app, a Restart OpenTB button switches the home-screen icon right away. On the website, Settings explain how your phone changes the home-screen icon.' },
  { icon: 'phone', text: 'In the app: updates download from your OpenTB server while you keep using the app, pick up again if the connection drops, and install with no questions on Android 12 and newer. This needs the new app installed by hand once.' },
] },
{ version: '0.2.15', date: '2026-10-17', changes: [
  { icon: 'clock', text: 'SMS tickets get a timer: after you buy one, the map’s ticket button counts down how long it’s still valid.' },
  { icon: 'phone', text: 'In the app: OpenTB can send the ticket SMS itself, after asking you, so it knows it was sent. It never reads your messages.' },
  { icon: 'pin', text: 'Your location catches up straight away when you come back to OpenTB from another app.' },
  { icon: 'phone', text: 'The weather on the map opens your phone’s weather app on iPhones and on Samsung, Xiaomi and Huawei phones, and on any phone in the app.' },
  { icon: 'phone', added: 1, text: 'Updates now install by themselves in the background: no more closing and reopening OpenTB to get them.' },
  { icon: 'stop', added: 1, text: 'Fixed: opening a tab right after an update could leave a black screen until OpenTB was closed.' },
  { icon: 'stop', added: 2, text: 'Your favourite stops show on the map as gold stars, even zoomed out, so they’re easy to find.' },
  { icon: 'bus', added: 2, text: 'On computers, metro arrivals show the train in its line’s colours, as on phones.' },
  { icon: 'stop', added: 2, text: 'Fixed: with several stops open, closing or adding one, or changing the vehicle filter, could close the others.' },
  { icon: 'phone', added: 2, text: 'Fixed: after an update in the background, the stops you had open stay open, and the What’s new card no longer closes by itself.' },
  { icon: 'phone', added: 2, text: 'Fixed: the back button closes only the panel on top, such as a line’s timetable over its stop.' },
  { icon: 'bus', added: 3, text: 'Fixed: when STB stops sending live positions, a line’s page says so and shows where its vehicles were last, instead of “0 vehicles”.' },
  { icon: 'phone', added: 3, text: 'Fixed: the browser’s translation no longer mangles OpenTB (such as “21 de ani” for tram 21). OpenTB has its own Romanian and English in Settings.' },
  { icon: 'phone', added: 3, text: 'Fixed: on iPhones, OpenTB asks for your location once when you open it, not again on every page and every half minute.' },
  { icon: 'bus', added: 4, text: 'Fixed: when STB’s alerts feed has been empty for hours, the Alerts tab says STB isn’t sending alerts, instead of “all running normally”.' },
] },
{ version: '0.2.14', date: '2026-10-16', changes: [
  { icon: 'clock', text: 'The look-ahead window now reaches past midnight: late in the evening you see the first trips of the morning, with Saturday’s and Sunday’s timetables when the next day is one.' },
  { icon: 'stop', text: 'On phones, drag the arrivals all the way up to fill the screen.' },
  { icon: 'pin', text: 'The locate button sits in the same place on line pages as on the map.' },
  { icon: 'pin', text: 'A line’s Timetable opens at the stop nearest to you.' },
  { icon: 'phone', text: 'In the app: the notification test says what to check when nothing shows up.' },
] },
{ version: '0.2.13', date: '2026-10-14', changes: [
  { icon: 'stop', text: 'Bus, tram and trolleybus stops now come straight from info.stb, so stops that showed nothing, like Intrarea Diamantului (482), show their times.' },
  { icon: 'clock', text: 'Every line has a Timetable button: today’s departures at any stop, with the next one highlighted.' },
  { icon: 'snow', text: 'The AC tab fills in the vehicle number from the line you were following in the Lines tab too.' },
  { icon: 'bus', text: 'With several stops open, the map shows the vehicles coming to each of them.' },
  { icon: 'pin', text: 'Your dot follows you as you move, and live vehicles come back by themselves after info.stb was down.' },
  { icon: 'phone', text: 'In the app: Attach files opens your files, and the app offers to turn Location on.' },
] },
];

// The versions from before What's new existed, for the changelog only
// (Settings > About): the card never lists them.
const HISTORY: Release[] = [
{ version: '0.2.12', date: '2026-10-13', changes: [
  { icon: 'stop', text: 'Several stops at once: open the other stops in the same place, or add any stop from the map, up to four, each with its own arrivals. The star saves them as one favourite.' },
  { icon: 'pin', text: 'The locate button finds you as soon as OpenTB opens, never disappears, and says why when it can’t find you.' },
  { icon: 'phone', text: 'Bug reports and feedback can carry files, up to 10 MB per message.' },
  { icon: 'bus', text: 'The arrivals say when info.stb is down and timetables are shown instead.' },
] },
{ version: '0.2.11', date: '2026-10-13', changes: [
  { icon: 'phone', text: 'Every device has a name, asked when OpenTB first opens, and is known by its own id instead of its address.' },
  { icon: 'snow', text: 'AC reports count per device: one vote per vehicle, at most 2 reports a day about one vehicle and 20 in all.' },
  { icon: 'bus', text: 'Metro trains are drawn in their line’s colours in the arrivals.' },
  { icon: 'phone', text: 'A bug report and feedback box at the end of Settings, and an admin page for the server’s owner.' },
  { icon: 'pin', text: 'The map loads its tiles and stops while you drag it; the locate button moved to the bottom right, tickets to the bottom left.' },
] },
{ version: '0.2.10', date: '2026-10-12', changes: [
  { icon: 'bus', text: 'M5 is one line: one tile, one line page with all its branches, and one list at each station.' },
  { icon: 'snow', text: 'Both AC counters open the reports they count.' },
  { icon: 'pin', text: 'Line pages show where you are, with a locate button.' },
  { icon: 'phone', text: 'Back closes an open panel before leaving the page or the app, and settings and favourites stick even right after a change.' },
] },
{ version: '0.2.9', date: '2026-10-11', changes: [
  { icon: 'phone', text: 'Easier to read: hints, buttons and line badges have enough contrast in every theme, and green buttons no longer turn salmon when pressed.' },
  { icon: 'phone', text: 'In the app: home-network addresses typed without a dot connect, and setup errors show in red.' },
] },
{ version: '0.2.8', date: '2026-10-10', changes: [
  { icon: 'pin', text: 'Faster map zooming, double tap to zoom anywhere, and one-finger zoom like in Google Maps.' },
  { icon: 'phone', text: 'New Settings: a search at the top and one page per category.' },
  { icon: 'phone', text: 'In the app: the weather opens in the browser when the phone has no weather app.' },
] },
{ version: '0.2.7', date: '2026-10-10', changes: [
  { icon: 'phone', text: 'In the app: when OpenTB can’t be reached, it says why (no connection, not at home, server off) and what to do.' },
] },
{ version: '0.2.6', date: '2026-10-10', changes: [
  { icon: 'phone', text: 'In the app: a loading screen instead of a black one while OpenTB connects, and a quicker “can’t reach the server” screen.' },
] },
{ version: '0.2.5', date: '2026-10-10', changes: [
  { icon: 'bell', text: 'Notifications for favourite stops and followed lines, even with OpenTB closed, and a bell on every line to follow it.' },
  { icon: 'snow', text: 'AC reports are votes that fade over two weeks, can be shared between OpenTB servers, and need a device name.' },
  { icon: 'bus', text: 'Line numbers on the vehicles and routes on the map, each line in its own shade, and “At the stop” on vehicle cards.' },
  { icon: 'phone', text: 'The Android app: OpenTB as an app, with notifications, updates from inside the app and the logo you pick as its icon.' },
] },
{ version: '0.2.5', date: '2026-05-13', before: true, changes: [
  { icon: 'bus', text: 'A live map of every stop, with the arrivals at any stop, the vehicles on their way and their routes drawn.' },
  { icon: 'stop', text: 'Stop search, favourite stops, ticket buying through STB’s channels and a guide to buying on board.' },
  { icon: 'clock', text: 'OpenTB’s own estimates for vehicles info.stb gives no time for, and warnings on lines with incidents.' },
  { icon: 'pin', text: 'The weather on the map, metro stations in their lines’ colours, and stop groups that stay fast when zooming.' },
  { icon: 'phone', text: 'Romanian and English, dark, light and AMOLED themes, and the faulty-AC list.' },
] },
];
const { version: VERSION, changes: CHANGES } = RELEASES[0];

const ROUND = Math.max(0, ...CHANGES.map((c) => c.added ?? 0));
// "0.2.15", then "0.2.15+1", "0.2.15+2" as changes are added.
export const CHANGES_ID = ROUND ? `${VERSION}+${ROUND}` : VERSION;

// The additions this device hasn't seen, marked only when it had seen an
// earlier list of this version (after an older one, everything is new).
function freshFrom(last: string | null): number {
  const [version, round] = (last ?? '').split('+');
  return version === VERSION ? Number(round) || 0 : Infinity;
}

// The versions this device missed: those after the last one it saw, or
// all of them on a device from before What's new existed.
function missedSince(last: string | null): Release[] {
  const version = (last ?? '').split('+')[0];
  return RELEASES.filter((r) => !version || r.version === VERSION || compareVersions(r.version, version) > 0);
}

function seen(): string | null {
  try { return localStorage.getItem(SEEN_KEY); } catch { return CHANGES_ID; }
}
function markSeen(): void {
  try { localStorage.setItem(SEEN_KEY, CHANGES_ID); } catch { /* shows again next time */ }
}

// Decided once per start: a device that hadn't confirmed its name yet
// is new to OpenTB (the name is asked first thing), so it has nothing
// to catch up on.
let decided: boolean | null = null;
let seenRound = 0;
let missed: Release[] = RELEASES.slice(0, 1);
function shouldShow(): boolean {
  if (decided == null) {
    const last = seen();
    seenRound = freshFrom(last);
    missed = missedSince(last);
    if (last === CHANGES_ID) decided = false;
    else if (last == null && !useSettings.getState().deviceNameConfirmed) { markSeen(); decided = false; }
    else decided = true;
  }
  return decided;
}

export function WhatsNew() {
  const t = useT();
  const [open, setOpen] = useState(shouldShow);
  // Waits for the device-name question, so the two never stack.
  const nameDone = useSettings((s) => s.deviceNameConfirmed);
  const close = () => { markSeen(); decided = false; setOpen(false); };
  const admin = useIsAdmin();
  const shown = missed
    .map((r) => ({ ...r, changes: r.changes.filter((c) => admin || !c.admin) }))
    .filter((r) => r.changes.length > 0);
  const apkDone = useApkUpdate((s) => s.checked && !s.offer);
  // Nothing left for this device (only admin changes): no card.
  const showing = open && nameDone && apkDone && shown.length > 0;
  useBackCloses(showing, close, true);
  if (!showing) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="opentb-whats-new-title"
      className="fixed inset-0 z-[3900] flex items-end sm:items-center justify-center p-3 sm:p-4 bg-black/50"
    >
      <div className="opentb-sheet-in w-full max-w-sm card overflow-hidden shadow-[var(--shadow-pop)]">
        <div
          className="relative px-5 pt-5 pb-4 text-white overflow-hidden"
          style={{ background: 'radial-gradient(120% 120% at 100% 0%, #7ED957 0%, transparent 55%), linear-gradient(150deg, #33AA44 0%, #1F7A2E 100%)' }}
        >
          <Confetti />
          <p className="relative text-[11px] font-bold uppercase tracking-[0.14em] opacity-90">{t('Updated')}</p>
          <h2 id="opentb-whats-new-title" className="relative mt-0.5 text-[22px] font-extrabold leading-tight">
            {t('What’s new in OpenTB')} <span aria-hidden>🎉</span>
          </h2>
          <p className="relative mt-1 text-[13px] leading-snug opacity-95">
            {shown.length > 1
              ? t('You missed {n} updates. Here’s everything, newest first.', { n: shown.length })
              : t('Here’s what got better since your last visit.')}
          </p>
        </div>
        <div className="opentb-scroll max-h-[46dvh] overflow-y-auto px-4 py-3 space-y-4">
          {shown.map((r) => (
            <section key={r.version} aria-label={t('Version {v}', { v: r.version })}>
              {shown.length > 1 && (
                <h3 className="mb-2 text-[11px] font-bold uppercase tracking-[0.1em] text-[color:var(--color-text-3)]">
                  {t('Version {v}', { v: r.version })}
                </h3>
              )}
              <ul className="space-y-2.5">
                {listed(r).map((c) => (
                  <li key={c.text} className={`flex items-start gap-3 ${isFresh(c) ? 'opentb-whats-new-added -mx-2 px-2 py-2 rounded-[10px]' : ''}`}>
                    <span className="shrink-0 w-8 h-8 grid place-items-center rounded-full bg-[color:var(--color-primary-soft)] text-[color:var(--color-primary-text)]">
                      <ChangeIcon icon={c.icon} />
                    </span>
                    <span className="pt-1 text-[13px] leading-snug text-[color:var(--color-text-1)]">
                      {isFresh(c) && <span className="mr-1.5 align-[1px] text-[10px] font-bold uppercase tracking-[0.08em] text-[color:var(--color-warn)]">{t('Just added')}</span>}
                      {c.admin && <AdminTag />}
                      {t(c.text)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <div className="px-4 pb-4 pt-1">
          <button type="button" onClick={close} className="btn-primary w-full py-2.5 text-[14px]" autoFocus>
            {t('Great, got it')}
          </button>
        </div>
      </div>
    </div>
  );
}

const isFresh = (c: Change) => (c.added ?? 0) > seenRound;

// The newest additions first, the version's first list after them.
function listed(r: Release): Change[] {
  return [...r.changes].sort((a, b) => (b.added ?? 0) - (a.added ?? 0));
}

// Every version from the start, newest first (Settings > About >
// Changelog). Changes added later to a version sit on top of it.
export function Changelog() {
  const t = useT();
  const locale = useLocale();
  // Lines for admins show only to admins, as in What's new.
  const admin = useIsAdmin();
  const day = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <div className="space-y-4">
      <p className="px-1 text-[13px] text-[color:var(--color-text-2)]">{t('Every change to OpenTB since the first version, newest first.')}</p>
      {[...RELEASES, ...HISTORY].map((r) => {
        const changes = listed(r).filter((c) => admin || !c.admin);
        if (changes.length === 0) return null;
        const title = r.before ? t('Before version {v}', { v: r.version }) : t('Version {v}', { v: r.version });
        return (
          <section key={title} aria-label={title} className="card px-4 py-3">
            <h3 className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="text-[14px] font-bold text-[color:var(--color-text-1)]">{title}</span>
              <span className="text-[12px] text-[color:var(--color-text-3)]">
                {r.before ? t('Since {date}', { date: day(r.date) }) : day(r.date)}
              </span>
            </h3>
            <ul className="space-y-2.5">
              {changes.map((c) => (
                <li key={c.text} className="flex items-start gap-3">
                  <span className="shrink-0 w-8 h-8 grid place-items-center rounded-full bg-[color:var(--color-primary-soft)] text-[color:var(--color-primary-text)]">
                    <ChangeIcon icon={c.icon} />
                  </span>
                  <span className="pt-1 text-[13px] leading-snug text-[color:var(--color-text-1)]">
                    {c.admin && <AdminTag />}
                    {t(c.text)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function AdminTag() {
  const t = useT();
  return (
    <span className="mr-1.5 align-[1px] text-[10px] font-bold uppercase tracking-[0.08em] text-[color:var(--color-text-3)]">
      {t('For administrators')}
    </span>
  );
}

// A few dots of colour in the header, in the modes' colours.
function Confetti() {
  const dots = [
    { x: '78%', y: '18%', r: 5, c: '#F4B43A' },
    { x: '88%', y: '52%', r: 3.5, c: '#FFFFFF' },
    { x: '66%', y: '70%', r: 4, c: '#5DD3FA' },
    { x: '93%', y: '82%', r: 3, c: '#BE1622' },
    { x: '58%', y: '28%', r: 2.5, c: '#FFFFFF' },
  ];
  return (
    <svg aria-hidden className="absolute inset-0 w-full h-full pointer-events-none">
      {dots.map((d, i) => <circle key={i} cx={d.x} cy={d.y} r={d.r} fill={d.c} opacity={0.85} />)}
    </svg>
  );
}

function ChangeIcon({ icon }: { icon: Icon }) {
  const p = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  switch (icon) {
    case 'stop': return <svg {...p}><path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11Z" /><circle cx="12" cy="10" r="2.3" /></svg>;
    case 'clock': return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
    case 'snow': return <svg {...p}><path d="M12 2v20M4.9 7l14.2 10M4.9 17 19.1 7M9.5 4 12 6.5 14.5 4M9.5 20 12 17.5 14.5 20" /></svg>;
    case 'bus': return <svg {...p}><rect x="4" y="3" width="16" height="15" rx="3" /><path d="M4 11h16M8 21v-3M16 21v-3" /><circle cx="8" cy="14.5" r="0.6" /><circle cx="16" cy="14.5" r="0.6" /></svg>;
    case 'pin': return <svg {...p}><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></svg>;
    case 'phone': return <svg {...p}><rect x="6" y="2" width="12" height="20" rx="2.5" /><path d="M11 18h2" /></svg>;
    case 'bell': return <svg {...p}><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>;
  }
}

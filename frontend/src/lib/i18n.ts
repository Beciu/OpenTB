// Interface language. The English copy in the components doubles as
// the lookup key, so a missing translation renders the English rather
// than a key name, and adding a language means adding one dictionary.
//
// Placeholders are {braces}: t('{n} stops', { n: 12 }). A Romanian
// string can write {n:de} instead, which adds the "de" that Romanian
// requires when a count ends above nineteen — 3 stații, but 27 de
// stații.

import { useCallback, useSyncExternalStore } from 'react';
import { useSettings, type LanguagePref } from '../store';
import type { VehicleClass } from '../types';

export type Lang = 'en' | 'ro';

export const LANGUAGE_OPTIONS: Array<{ value: Lang; label: string }> = [
  { value: 'en', label: 'English' },
  { value: 'ro', label: 'Română' },
];

// BCP-47 tag for Intl (dates, number formats).
export const LOCALE: Record<Lang, string> = { en: 'en-GB', ro: 'ro-RO' };

const RO: Record<string, string> = {
  // --- Settings rework (pages/SettingsPage)
  'Bugs and ideas': 'Probleme și idei',
  'With a stop open': 'Cu o stație deschisă',
  'For developers': 'Pentru dezvoltatori',
  'Auto': 'Automat',
  'Live: GPS positions only. Schedule: the timetable only. Both: live first, then the timetable.': 'În timp real: doar pozițiile GPS. Orar: doar programul. Ambele: întâi în timp real, apoi programul.',
  'Upcoming arrivals under each line at a stop, live ones first.': 'Sosirile următoare sub fiecare linie dintr-o stație, întâi cele în timp real.',
  'How far ahead arrivals show, night lines included.': 'Cât de departe în viitor apar sosirile, inclusiv liniile de noapte.',
  'Where there is room, vehicle cards list every detail, unknown ones too (AC, passengers, plate). Off, they list only what is known.': 'Unde e loc, cardurile vehiculelor arată toate detaliile, și pe cele necunoscute (AC, pasageri, număr). Oprit, arată doar ce se știe.',
  'How long STB’s warnings stay on a line in the arrivals once solved or posted. 0 hides them there; the Alerts tab still lists them all.': 'Cât rămân avertizările STB pe o linie la sosiri după ce problema e rezolvată sau anunțul e publicat. 0 le ascunde acolo; fila Anunțuri le arată în continuare pe toate.',
  'AMOLED is the dark theme on true black, which saves power on OLED screens.': 'AMOLED e tema întunecată pe negru complet, care economisește bateria pe ecranele OLED.',
  'Auto follows your phone or browser: Romanian if it’s set to Romanian, English otherwise.': 'Automat urmează telefonul sau browserul: română dacă e setat pe română, altfel engleză.',
  'The green circles fly apart and together as you zoom. Off zooms more smoothly on slower phones.': 'Cercurile verzi se despart și se adună când faci zoom. Oprit, zoomul e mai fluid pe telefoanele mai lente.',
  'Hours of weather on the map, starting with the current one. 0 hides it.': 'Câte ore de vreme arată harta, începând cu ora curentă. 0 o ascunde.',
  'The map shows the vehicles coming to the stop and the routes they take, and follows them.': 'Harta arată vehiculele care vin în stație și traseele lor și le urmărește.',
  'How many of each line’s vehicles the map shows, up to Vehicles per line in Arrivals. 0 shows none.': 'Câte vehicule din fiecare linie arată harta, cel mult cât Vehicule pe linie din Sosiri. 0 nu arată niciunul.',
  'A badge on the map saying whether routes, stops and vehicles came from info.stb or GTFS.': 'O etichetă pe hartă care arată dacă traseele, stațiile și vehiculele vin de la info.stb sau din GTFS.',
  // --- Changelog (components/WhatsNew Changelog, Settings > About)
  'Changelog': 'Istoric versiuni',
  'Every change since the first version': 'Toate schimbările de la prima versiune',
  'Every change to OpenTB since the first version, newest first.': 'Toate schimbările din OpenTB de la prima versiune, cele mai noi primele.',
  'Before version {v}': 'Înainte de versiunea {v}',
  'Since {date}': 'Din {date}',
  'A Changelog in Settings lists every change since the first version.': 'Istoricul versiunilor din Setări arată toate schimbările de la prima versiune.',
  "Weekly fleet and AC files: plain letters only (no diacritics), other companies' buses (STV, STCM, Regio Serv) listed with their operator, and a copy of every week in a public GitHub repository, OpenTB-db.": 'Fișierele săptămânale cu parcul și rapoartele de AC: doar litere simple (fără diacritice), autobuzele altor operatori (STV, STCM, Regio Serv) apar cu operatorul lor. Fiecare săptămână e copiată într-un depozit public pe GitHub, OpenTB-db.',
  'The Android app downloads now live in their own repository, OpenTB-APK.': 'Fișierele de instalare ale aplicației Android sunt acum într-un depozit separat, OpenTB-APK.',
  'Servers check the two live sources less often and wait while someone is using the app, so your live times always come first.': 'Serverele verifică mai rar cele două surse în timp real. Cât timp cineva folosește aplicația, verificarea așteaptă, ca orele tale în timp real să vină primele.',
  'Servers keep watch of both live sources (info.stb and mo-bi) and note each time one goes quiet and whether the other kept showing vehicles, to learn if mo-bi can stand in when info.stb is down.': 'Serverele urmăresc ambele surse live (info.stb și mo-bi) și notează de fiecare dată când una tace și dacă cealaltă a arătat în continuare vehiculele, ca să aflăm dacă mo-bi poate ține locul lui info.stb când acesta nu merge.',
  'Servers update themselves: every night they get the newest OpenTB from GitHub and restart on it, with nothing to build.': 'Serverele se actualizează singure: în fiecare noapte iau cea mai nouă versiune OpenTB de pe GitHub și repornesc cu ea, fără nimic de compilat.',
  'After a power cut, the server checks OpenTB can reach STB and restarts it by itself if not, so live times come back on their own.': 'După o pană de curent, serverul verifică dacă OpenTB ajunge la STB și, dacă nu, îl repornește singur, așa că timpii în timp real revin de la sine.',
  'In the app: the home-screen icon is no longer cut off at the edges.': 'În aplicație: pictograma de pe ecranul principal nu mai e tăiată la margini.',
  'Settings are tidier: map options all in Map, your device’s name in This device, feedback on its own page, one Language choice (Auto, English or Română), and bigger text and switches.': 'Setări mai ordonate: toate opțiunile hărții în Hartă, numele dispozitivului în Acest dispozitiv, sugestiile pe pagina lor, o singură alegere de limbă (Automat, English sau Română) și text și comutatoare mai mari.',
  'Several stops at once: open the other stops in the same place, or add any stop from the map, up to four, each with its own arrivals. The star saves them as one favourite.': 'Mai multe stații deodată: deschizi și celelalte stații din același loc sau adaugi orice stație de pe hartă, până la patru, fiecare cu sosirile ei. Steaua le salvează ca un singur favorit.',
  'The locate button finds you as soon as OpenTB opens, never disappears, and says why when it can’t find you.': 'Butonul de localizare te găsește imediat ce deschizi OpenTB, nu mai dispare și spune de ce, când nu te poate găsi.',
  'Bug reports and feedback can carry files, up to 10 MB per message.': 'Rapoartele de probleme și sugestiile pot avea fișiere atașate, până la 10 MB pe mesaj.',
  'The arrivals say when info.stb is down and timetables are shown instead.': 'Sosirile spun când info.stb nu funcționează și se arată programul în schimb.',
  'Every device has a name, asked when OpenTB first opens, and is known by its own id instead of its address.': 'Fiecare dispozitiv are un nume, cerut la prima deschidere a OpenTB, și e recunoscut după un id propriu, nu după adresă.',
  'AC reports count per device: one vote per vehicle, at most 2 reports a day about one vehicle and 20 in all.': 'Raportările de AC se numără pe dispozitiv: un vot pe vehicul, cel mult 2 raportări pe zi despre același vehicul și 20 în total.',
  'Metro trains are drawn in their line’s colours in the arrivals.': 'La sosiri, trenurile de metrou apar în culorile liniei lor.',
  'A bug report and feedback box at the end of Settings, and an admin page for the server’s owner.': 'O casetă pentru probleme și sugestii la finalul Setărilor și o pagină de administrare pentru proprietarul serverului.',
  'The map loads its tiles and stops while you drag it; the locate button moved to the bottom right, tickets to the bottom left.': 'Harta își încarcă imaginile și stațiile în timp ce o tragi; butonul de localizare s-a mutat în dreapta jos, biletele în stânga jos.',
  'M5 is one line: one tile, one line page with all its branches, and one list at each station.': 'M5 e o singură linie: o singură casetă, o pagină a liniei cu toate ramurile și o singură listă în fiecare stație.',
  'Both AC counters open the reports they count.': 'Ambele contoare de AC deschid raportările pe care le numără.',
  'Line pages show where you are, with a locate button.': 'Paginile liniilor arată unde ești, cu un buton de localizare.',
  'Back closes an open panel before leaving the page or the app, and settings and favourites stick even right after a change.': 'Înapoi închide panoul deschis înainte să părăsească pagina sau aplicația, iar setările și favoritele rămân salvate chiar și imediat după o schimbare.',
  'Easier to read: hints, buttons and line badges have enough contrast in every theme, and green buttons no longer turn salmon when pressed.': 'Mai ușor de citit: indicațiile, butoanele și insignele liniilor au contrast suficient în toate temele, iar butoanele verzi nu mai devin somon când le apeși.',
  'In the app: home-network addresses typed without a dot connect, and setup errors show in red.': 'În aplicație: adresele din rețeaua de acasă scrise fără punct se conectează, iar erorile de configurare apar cu roșu.',
  'Faster map zooming, double tap to zoom anywhere, and one-finger zoom like in Google Maps.': 'Zoom mai rapid pe hartă, dublu tap pentru zoom oriunde și zoom cu un deget, ca în Google Maps.',
  'New Settings: a search at the top and one page per category.': 'Setări noi: o căutare sus și câte o pagină pentru fiecare categorie.',
  'In the app: the weather opens in the browser when the phone has no weather app.': 'În aplicație: vremea se deschide în browser când telefonul nu are o aplicație de vreme.',
  'In the app: when OpenTB can’t be reached, it says why (no connection, not at home, server off) and what to do.': 'În aplicație: când OpenTB nu poate fi accesat, spune de ce (fără conexiune, nu ești acasă, serverul e oprit) și ce poți face.',
  'In the app: a loading screen instead of a black one while OpenTB connects, and a quicker “can’t reach the server” screen.': 'În aplicație: un ecran de încărcare în loc de unul negru cât timp OpenTB se conectează, iar ecranul „serverul nu răspunde” apare mai repede.',
  'Notifications for favourite stops and followed lines, even with OpenTB closed, and a bell on every line to follow it.': 'Notificări pentru stațiile favorite și liniile urmărite, chiar și cu OpenTB închis, și un clopoțel pe fiecare linie ca s-o urmărești.',
  'AC reports are votes that fade over two weeks, can be shared between OpenTB servers, and need a device name.': 'Raportările de AC sunt voturi care se estompează în două săptămâni, pot fi împărțite între serverele OpenTB și cer un nume de dispozitiv.',
  'Line numbers on the vehicles and routes on the map, each line in its own shade, and “At the stop” on vehicle cards.': 'Numerele liniilor pe vehicule și pe trasee pe hartă, fiecare linie în nuanța ei, și „În stație” pe cardurile vehiculelor.',
  'The Android app: OpenTB as an app, with notifications, updates from inside the app and the logo you pick as its icon.': 'Aplicația Android: OpenTB ca aplicație, cu notificări, actualizări din aplicație și logoul ales de tine ca pictogramă.',
  'A live map of every stop, with the arrivals at any stop, the vehicles on their way and their routes drawn.': 'O hartă live cu toate stațiile, sosirile în orice stație, vehiculele care vin și traseele lor desenate.',
  'Stop search, favourite stops, ticket buying through STB’s channels and a guide to buying on board.': 'Căutarea stațiilor, stații favorite, cumpărarea biletelor prin canalele STB și un ghid pentru cumpărarea la bord.',
  'OpenTB’s own estimates for vehicles info.stb gives no time for, and warnings on lines with incidents.': 'Estimările proprii OpenTB pentru vehiculele fără timp de la info.stb și avertizări pe liniile cu incidente.',
  'The weather on the map, metro stations in their lines’ colours, and stop groups that stay fast when zooming.': 'Vremea pe hartă, stațiile de metrou în culorile liniilor lor și grupuri de stații care rămân rapide la zoom.',
  'Romanian and English, dark, light and AMOLED themes, and the faulty-AC list.': 'Română și engleză, temele întunecată, luminoasă și AMOLED, și lista vehiculelor cu AC defect.',
  // --- Line timetable (components/LineTimetable)
  'Timetable': 'Program',
  'Line {name} timetable': 'Programul liniei {name}',
  'Stop': 'Stația',
  'Next departure': 'Următoarea plecare',
  'now': 'acum',
  'in {n} min': 'în {n} min',
  'at {time}': 'la {time}',
  'then {times}': 'apoi {times}',
  'today': 'azi',
  'No more departures today': 'Nu mai sunt plecări azi',
  'Today it ran {first}–{last}': 'Azi a circulat {first}–{last}',
  'No timetable for this stop today': 'Niciun program azi pentru această stație',
  'Couldn’t load the timetable': 'Programul nu s-a putut încărca',
  'Try again': 'Încearcă din nou',
  'This page didn’t load. Check your connection and try again.': 'Pagina nu s-a încărcat. Verifică conexiunea și încearcă din nou.',
  'Morning': 'Dimineața',
  'Daytime': 'Ziua',
  'Evening': 'Seara',
  'Night': 'Noaptea',
  'every ~{n} min': 'la ~{n} min',
  'Timetable from info.stb': 'Program de la info.stb',
  'Official timetable (GTFS)': 'Program oficial (GTFS)',
  'from an earlier day: info.stb isn’t answering': 'dintr-o zi anterioară: info.stb nu răspunde',
  // --- What's new (components/WhatsNew)
  'Updated': 'Actualizat',
  'What’s new in OpenTB': 'Ce e nou în OpenTB',
  'Here’s what got better since your last visit.': 'Iată ce s-a îmbunătățit de la ultima vizită.',
  'Great, got it': 'Super, am înțeles',
  'SMS tickets get a timer: after you buy one, the map’s ticket button counts down how long it’s still valid.':
    'Biletele prin SMS au cronometru: după ce cumperi unul, butonul de bilete de pe hartă arată cât timp mai e valabil.',
  'In the app: OpenTB can send the ticket SMS itself, after asking you, so it knows it was sent. It never reads your messages.':
    'În aplicație: OpenTB poate trimite singur SMS-ul pentru bilet, după ce te întreabă, așa că știe că a fost trimis. Nu îți citește niciodată mesajele.',
  'Your location catches up straight away when you come back to OpenTB from another app.':
    'Locația ta se actualizează imediat când revii în OpenTB din altă aplicație.',
  'The weather on the map opens your phone’s weather app on iPhones and on Samsung, Xiaomi and Huawei phones, and on any phone in the app.':
    'Vremea de pe hartă deschide aplicația de vreme a telefonului pe iPhone și pe telefoanele Samsung, Xiaomi și Huawei, iar în aplicație pe orice telefon.',
  'Updates now install by themselves in the background: no more closing and reopening OpenTB to get them.':
    'Actualizările se instalează acum singure, în fundal: nu mai trebuie să închizi și să redeschizi OpenTB ca să le primești.',
  'Fixed: opening a tab right after an update could leave a black screen until OpenTB was closed.':
    'Reparat: deschiderea unui tab imediat după o actualizare putea lăsa un ecran negru până la închiderea OpenTB.',
  'Your favourite stops show on the map as gold stars, even zoomed out, so they’re easy to find.':
    'Stațiile tale favorite apar pe hartă ca stele aurii, chiar și de departe, ca să le găsești ușor.',
  'On computers, metro arrivals show the train in its line’s colours, as on phones.':
    'Pe calculator, sosirile de metrou arată trenul în culorile liniei, ca pe telefon.',
  'Fixed: with several stops open, closing or adding one, or changing the vehicle filter, could close the others.':
    'Reparat: cu mai multe stații deschise, închiderea sau adăugarea uneia ori schimbarea filtrului de vehicule le putea închide pe celelalte.',
  'Fixed: after an update in the background, the stops you had open stay open, and the What’s new card no longer closes by itself.':
    'Reparat: după o actualizare în fundal, stațiile deschise rămân deschise, iar cardul „Ce e nou” nu se mai închide singur.',
  'Fixed: the back button closes only the panel on top, such as a line’s timetable over its stop.':
    'Reparat: butonul Înapoi închide doar panoul de deasupra, de exemplu programul unei linii peste stația ei.',
  'Fixed: when STB stops sending live positions, a line’s page says so and shows where its vehicles were last, instead of “0 vehicles”.':
    'Reparat: când STB nu mai trimite pozițiile în timp real, pagina liniei spune asta și arată unde au fost vehiculele ultima dată, în loc de „0 vehicule”.',
  'Fixed: the browser’s translation no longer mangles OpenTB (such as “21 de ani” for tram 21). OpenTB has its own Romanian and English in Settings.':
    'Reparat: traducerea browserului nu mai strică OpenTB (de exemplu „21 de ani” pentru tramvaiul 21). OpenTB are propria română și engleză în Setări.',
  'Fixed: on iPhones, OpenTB asks for your location once when you open it, not again on every page and every half minute.':
    'Reparat: pe iPhone, OpenTB îți cere locația o singură dată când îl deschizi, nu la fiecare pagină și la fiecare jumătate de minut.',
  'Fixed: when STB’s alerts feed has been empty for hours, the Alerts tab says STB isn’t sending alerts, instead of “all running normally”.':
    'Reparat: când fluxul de anunțuri STB e gol de ore întregi, fila Anunțuri spune că STB nu trimite anunțuri, în loc de „totul funcționează normal”.',
  'Fixed: on phones, Settings no longer squeeze a setting’s text into a narrow column next to a wide control such as the theme picker: the control goes under the text.':
    'Reparat: pe telefon, Setările nu mai înghesuie textul unei setări într-o coloană îngustă lângă un buton lat, cum e alegerea temei: butonul trece sub text.',
  'App logo: in the Android app, a Restart OpenTB button switches the home-screen icon right away. On the website, Settings explain how your phone changes the home-screen icon.':
    'Logo-ul aplicației: în aplicația Android, butonul Repornește OpenTB schimbă imediat iconița de pe ecranul principal. Pe site, Setările explică cum își schimbă telefonul iconița de pe ecranul principal.',
  'Just added': 'Adăugat acum',
  'Admins: link codes last a month and stay listed in Settings → Admins, with the time left or who used each and on which device (APK or PWA); any code can be deleted.':
    'Administratori: codurile de legare durează o lună și rămân în Setări → Administratori, cu timpul rămas sau cine le-a folosit și pe ce dispozitiv (APK sau PWA); orice cod se poate șterge.',
  'Admins sign in once on each of their devices and keep the admin pages anywhere, at home or on mobile data. The app and the phone’s browser link to each other by themselves, and every device says whether it uses the app (APK) or the browser (PWA).':
    'Administratorii se conectează o dată pe fiecare dispozitiv și păstrează paginile de admin oriunde, acasă sau pe date mobile. Aplicația și browserul telefonului se leagă singure una de alta, iar fiecare dispozitiv arată dacă folosește aplicația (APK) sau browserul (PWA).',
  'What’s new lists everything you missed, version by version, when you skipped updates.':
    '„Ce e nou” arată tot ce ai ratat, versiune cu versiune, când ai sărit peste actualizări.',
  // --- Admins (components/AdminPeople)
  'Delete this code? It stops working.': 'Ștergi acest cod? Nu mai funcționează.',
  '1 day left': '1 zi rămasă',
  '{n} days left': '{n} zile rămase',
  '{n} h left': '{n} h rămase',
  '{n} min left': '{n} min rămase',
  'Link codes': 'Coduri de legare',
  'No codes yet. Link another device makes one.': 'Niciun cod încă. Leagă alt dispozitiv creează unul.',
  'For {name}': 'Pentru {name}',
  'Expired {when}': 'A expirat {when}',
  'Used {when} by {device} ({kind})': 'Folosit {when} de {device} ({kind})',
  'an unnamed device': 'un dispozitiv fără nume',
  'Delete': 'Șterge',
  'Cancelled a link code': 'A anulat un cod de legare',
  'Deleted a link code': 'A șters un cod de legare',
  'This device is now linked to {name}’s admin.': 'Acest dispozitiv e acum legat de contul de admin al lui {name}.',
  'This device': 'Acest dispozitiv',
  'Admin as {name}': 'Admin ca {name}',
  'Owner': 'Proprietar',
  'Use admin in this phone’s browser': 'Folosește adminul în browserul telefonului',
  'Opens OpenTB in the browser, already linked to you. No code to type.': 'Deschide OpenTB în browser, deja legat de tine. Fără cod de tastat.',
  'Use admin in the OpenTB app': 'Folosește adminul în aplicația OpenTB',
  'Opens the OpenTB app on this phone, already linked to you. Needs the app’s latest version.': 'Deschide aplicația OpenTB de pe acest telefon, deja legată de tine. Are nevoie de ultima versiune a aplicației.',
  'Link another device': 'Leagă alt dispozitiv',
  'Shows a code to enter on your other phone or computer, in Settings → Admins.': 'Arată un cod de introdus pe celălalt telefon sau calculator, în Setări → Administratori.',
  'Admins': 'Administratori',
  'You': 'Tu',
  'Link code': 'Cod de legare',
  'Remove {name} as an admin, on every device?': 'Îl scoți pe {name} din administratori, de pe toate dispozitivele?',
  'No device linked yet: give them a link code.': 'Niciun dispozitiv legat încă: dă-i un cod de legare.',
  'last seen {when}': 'văzut ultima dată {when}',
  'Stop being an admin on this device?': 'Nu mai ești admin pe acest dispozitiv?',
  'Remove this device?': 'Scoți acest dispozitiv?',
  'Sign out': 'Deconectează',
  'Home network': 'Rețeaua de acasă',
  'On: every device on the server’s own network is an admin too, guests included. Turn it off with ADMIN_LAN=off in the server’s .env.': 'Pornit: orice dispozitiv din rețeaua serverului e și el admin, inclusiv musafirii. Se oprește cu ADMIN_LAN=off în .env-ul serverului.',
  'Off: only the people above are admins. ADMIN_LAN=on in the server’s .env makes every device on its own network an admin too.': 'Oprit: doar persoanele de mai sus sunt administratori. ADMIN_LAN=on în .env-ul serverului face admin și orice dispozitiv din rețeaua lui.',
  'Activity': 'Activitate',
  'Nothing yet.': 'Nimic încă.',
  'by {name}': 'de {name}',
  'That code doesn’t work: it was mistyped, already used or older than a month.': 'Codul nu merge: e greșit, a fost deja folosit sau e mai vechi de o lună.',
  'Too many wrong codes. Try again in 15 minutes.': 'Prea multe coduri greșite. Încearcă din nou peste 15 minute.',
  'Someone already runs this server: ask them for a link code.': 'Serverul are deja un administrator: cere-i un cod de legare.',
  'Claim the server from a device on its own network (at home).': 'Revendică serverul de pe un dispozitiv din rețeaua lui (acasă).',
  'Type a name: letters, digits, spaces, dots and dashes.': 'Scrie un nume: litere, cifre, spații, puncte și liniuțe.',
  'The owner keeps at least one device.': 'Proprietarul păstrează cel puțin un dispozitiv.',
  'Only the owner can do that.': 'Doar proprietarul poate face asta.',
  'Couldn’t reach the server. Try again.': 'Serverul nu răspunde. Încearcă din nou.',
  'You run this server now, as {name}.': 'Acum administrezi acest server, ca {name}.',
  'This device is an admin because it is on the server’s own network (ADMIN_LAN). Link it to an admin person to see and manage the admins.': 'Acest dispozitiv e admin pentru că e în rețeaua serverului (ADMIN_LAN). Leagă-l de o persoană administrator ca să vezi și să gestionezi administratorii.',
  'Claim this server': 'Revendică serverul',
  'Nobody runs this server yet. Claim it from this device and you become its owner: you add the other admins and link your own app and browsers.': 'Serverul nu are încă administrator. Revendică-l de pe acest dispozitiv și devii proprietarul lui: adaugi ceilalți administratori și îți legi aplicația și browserele.',
  'Your name': 'Numele tău',
  'Become the owner': 'Devino proprietar',
  'An admin can give this device admin rights: on one of their devices, Settings → Admins shows a code. It works once, for a month.': 'Un administrator poate da drepturi de admin acestui dispozitiv: pe unul dintre dispozitivele lui, Setări → Administratori arată un cod. Merge o singură dată, timp de o lună.',
  'Link this device': 'Leagă acest dispozitiv',
  'Add an admin': 'Adaugă un administrator',
  'They get a link code to enter on their device, in Settings → Admins; then they link their other devices themselves.': 'Primește un cod de legare de introdus pe dispozitivul lui, în Setări → Administratori; apoi își leagă singur celelalte dispozitive.',
  'Their name': 'Numele lui',
  'Add': 'Adaugă',
  'Works once, until {date}.': 'Merge o singură dată, până pe {date}.',
  'Link copied': 'Link copiat',
  'Copy the link': 'Copiază linkul',
  'Nobody runs this server yet: claim it from this device.': 'Serverul nu are încă administrator: revendică-l de pe acest dispozitiv.',
  'Got a link code from an admin? Enter it here.': 'Ai primit un cod de legare de la un administrator? Introdu-l aici.',
  'Open': 'Deschide',
  'Claimed the server': 'A revendicat serverul',
  'Made a link code': 'A creat un cod de legare',
  'Linked a device': 'A legat un dispozitiv',
  'Removed a device': 'A scos un dispozitiv',
  'Added an admin': 'A adăugat un administrator',
  'Removed an admin': 'A scos un administrator',
  'Fixed: stopping the map mid-flight (with a finger or the locate button) no longer leaves the vehicles’ routes drawn in the wrong place, folding the arrivals zooms in on the stop and its vehicles when there’s room, and the locate button keeps the map on you.':
    'Reparat: oprirea hărții în mijlocul unei mișcări (cu degetul sau cu butonul de localizare) nu mai lasă traseele vehiculelor desenate în locul greșit, strângerea sosirilor apropie harta de stație și de vehicule când e loc, iar butonul de localizare ține harta pe tine.',
  'In the app: updates download from your OpenTB server while you keep using the app, pick up again if the connection drops, and install with no questions on Android 12 and newer. This needs the new app installed by hand once.':
    'În aplicație: actualizările se descarcă de pe serverul tău OpenTB în timp ce folosești aplicația, continuă dacă se întrerupe conexiunea și se instalează fără întrebări pe Android 12 și mai nou. E nevoie ca noua aplicație să fie instalată o dată de mână.',
  'You missed {n} updates. Here’s everything, newest first.': 'Ai ratat {n} actualizări. Iată tot, de la cea mai nouă.',
  'Version {v}': 'Versiunea {v}',
  'The look-ahead window now reaches past midnight: late in the evening you see the first trips of the morning, with Saturday’s and Sunday’s timetables when the next day is one.':
    'Intervalul de căutare trece acum de miezul nopții: seara târziu vezi primele curse de dimineață, cu programul de sâmbătă sau de duminică atunci când a doua zi e una dintre ele.',
  'On phones, drag the arrivals all the way up to fill the screen.':
    'Pe telefon, trage sosirile până sus ca să umple tot ecranul.',
  'The locate button sits in the same place on line pages as on the map.':
    'Butonul de localizare stă în același loc pe paginile liniilor ca pe hartă.',
  'A line’s Timetable opens at the stop nearest to you.':
    'Programul unei linii se deschide la stația cea mai apropiată de tine.',
  'In the app: the notification test says what to check when nothing shows up.':
    'În aplicație: testul de notificări îți spune ce să verifici când nu apare nimic.',
  'Bus, tram and trolleybus stops now come straight from info.stb, so stops that showed nothing, like Intrarea Diamantului (482), show their times.':
    'Stațiile de autobuz, tramvai și troleibuz vin acum direct de la info.stb, așa că stațiile care nu arătau nimic, ca Intrarea Diamantului (482), își arată orele.',
  'Every line has a Timetable button: today’s departures at any stop, with the next one highlighted.':
    'Fiecare linie are un buton Program: plecările de azi din orice stație, cu următoarea evidențiată.',
  'The AC tab fills in the vehicle number from the line you were following in the Lines tab too.':
    'Fila AC completează numărul vehiculului și după linia pe care o urmăreai în fila Linii.',
  'With several stops open, the map shows the vehicles coming to each of them.':
    'Cu mai multe stații deschise, harta arată vehiculele care vin spre fiecare dintre ele.',
  'Your dot follows you as you move, and live vehicles come back by themselves after info.stb was down.':
    'Punctul tău te urmează când te miști, iar vehiculele live revin singure după ce info.stb a căzut.',
  'In the app: Attach files opens your files, and the app offers to turn Location on.':
    'În aplicație: Atașează fișiere îți deschide fișierele, iar aplicația se oferă să pornească Locația.',
  // --- Navigation / page titles
  'Map': 'Hartă',
  'Lines': 'Linii',
  'Alerts': 'Anunțuri',
  'AC': 'AC',
  'Settings': 'Setări',
  'Primary navigation': 'Navigare principală',
  'Close': 'Închide',
  'Clear': 'Șterge',

  // --- Arrivals panel
  'Arrivals': 'Sosiri',
  'Loading…': 'Se încarcă…',
  'Pick a stop': 'Alege o stație',
  'Couldn’t load arrivals. {error}': 'Nu s-au putut încărca sosirile. {error}',
  'No active service at this stop right now.': 'Nicio cursă activă în această stație acum.',
  'Timetable for now: live times are loading…': 'Deocamdată orarul: timpii live se încarcă…',
  'Open line {name}': 'Deschide linia {name}',
  'Open line {name} ({dir})': 'Deschide linia {name} ({dir})',
  'Live': 'În timp real',
  'Scheduled': 'Programat',
  'Metro train': 'Tren de metrou',
  // --- Device names, AC caps, info.stb limits (0.2.11)
  'MANDATORY FOR TESTING PURPOSES': 'OBLIGATORIU PENTRU TESTARE',
  'Is this name correct?': 'Numele acesta e corect?',
  'Change it if you like, then save.': 'Schimbă-l dacă vrei, apoi salvează.',
  'Yes, save': 'Da, salvează',
  'Admin': 'Administrator',
  'This device is on the server’s own network, so it sees the admin pages.': 'Acest dispozitiv este în rețeaua serverului, așa că vede paginile de administrare.',
  'Bug reports and feedback': 'Probleme și sugestii primite',
  'Report a bug or send feedback': 'Raportează o problemă sau trimite o sugestie',
  'What went wrong, or what would you like? Say what you tapped and what you expected.': 'Ce n-a mers sau ce ți-ai dori? Spune ce ai atins și ce te așteptai să se întâmple.',
  'Goes to whoever runs this server, with this device’s name.': 'Ajunge la cine administrează serverul, cu numele acestui dispozitiv.',
  'Send': 'Trimite',
  'Sent. Thank you!': 'Trimis. Mulțumim!',
  'That’s 20 messages today, the most for one day. Try again tomorrow.': 'Ai trimis azi 20 de mesaje, cele mai multe pentru o zi. Încearcă din nou mâine.',
  'Couldn’t send. Try again.': 'Nu s-a putut trimite. Încearcă din nou.',
  'Nothing sent yet.': 'Nimic trimis încă.',
  'Only for devices on the server’s own network.': 'Doar pentru dispozitivele din rețeaua serverului.',
  'Search device names': 'Caută după numele dispozitivului',
  'No device matches “{q}”.': 'Niciun dispozitiv nu se potrivește cu „{q}”.',
  'Sending…': 'Se trimite…',
  'Sending as': 'Trimiți ca',
  'This device needs a name to send a report.': 'Dispozitivul are nevoie de un nume ca să trimită un raport.',
  'You’ve reported this vehicle twice today. You can report it again tomorrow.': 'Ai raportat deja de două ori azi acest vehicul. Îl poți raporta din nou mâine.',
  'You’ve sent 20 reports today, the most for one day. You can send more tomorrow.': 'Ai trimis azi 20 de rapoarte, cele mai multe pentru o zi. Poți trimite altele mâine.',
  'This device’s name': 'Numele acestui dispozitiv',
  'Every device using OpenTB has a name, so the server can tell devices apart (in AC reports, for example). It stays on this server and is never shared.': 'Fiecare dispozitiv care folosește OpenTB are un nume, ca serverul să le poată deosebi (de exemplu la rapoartele AC). Rămâne pe acest server și nu e partajat niciodată.',
  'Device name': 'Numele dispozitivului',
  'Letters, digits, spaces and . _ \' - only.': 'Doar litere, cifre, spații și . _ \' -',
  'Cancel': 'Anulează',
  'Save': 'Salvează',
  'info.stb limits': 'Limitele info.stb',
  'info.stb gives each token a budget of calls. When it runs out, info.stb refuses the next call (a throttle); OpenTB gets a new token and carries on, or, if that is refused too, pauses every call for a while. Kept for the last {days} days.': 'info.stb dă fiecărui token un număr de cereri. Când se termină, info.stb refuză cererea următoare (o limitare); OpenTB ia un token nou și continuă sau, dacă și acela e refuzat, oprește toate cererile o vreme. Se păstrează ultimele {days} zile.',
  'Today': 'Azi',
  'throttles': 'limitări',
  'throttle': 'limitare',
  '{n} throttle': '{n} limitare',
  'in {n} throttle': 'într-o limitare',
  '{n} call': '{n} cerere',
  'with a pause': 'cu pauză',
  'calls lost': 'cereri pierdute',
  'By day': 'Pe zile',
  '{n} throttles': '{n:de} limitări',
  '{n} paused': '{n} cu pauză',
  'Devices whose calls came before a throttle': 'Dispozitivele ale căror cereri au precedat o limitare',
  'The server itself': 'Serverul însuși',
  'Unnamed device ({id})': 'Dispozitiv fără nume ({id})',
  'in {n} throttles': 'în {n:de} limitări',
  '{n} calls': '{n:de} cereri',
  'Every throttle, newest first': 'Toate limitările, cele mai noi primele',
  'Paused {s} s': 'Pauză {s} s',
  'New token': 'Token nou',
  'call lost': 'cerere pierdută',
  'After {a} calls on the token; {b} calls in the minute before': 'După {a:de} cereri pe token; {b:de} cereri în minutul dinainte',
  'Show more': 'Arată mai multe',
  'None yet': 'Niciuna încă',
  'Live position': 'Poziție în timp real',
  'Schedule': 'Orar',
  '{n} on board': 'la bord: {n}',
  'Now': '0 min',
  'AC confirmed': 'AC confirmat',
  'AC broken': 'AC defect',
  'No AC': 'Fără AC',

  // --- Vehicle panel
  'Vehicle': 'Vehicul',
  'Unknown': 'Necunoscut',
  'Line': 'Linia',
  'Line {name}': 'Linia {name}',
  'Model': 'Model',
  'Fleet number': 'Număr de parc',
  'Type': 'Tip',
  'Direction': 'Sens',
  'Tour': 'Tur',
  'Retour': 'Retur',
  'Passengers': 'Pasageri',
  'Air conditioning': 'Aer condiționat',
  'Has AC': 'Are AC',
  'Confirmed working': 'Confirmat funcțional',
  'Reported broken': 'Raportat defect',
  'Sensor offline': 'Senzor indisponibil',
  'No sensor': 'Fără senzor',
  'Was the AC actually broken on this trip?': 'AC-ul chiar era defect în această cursă?',
  'Was the AC actually working on this trip?': 'AC-ul chiar funcționa în această cursă?',
  'Submitting…': 'Se trimite…',
  'Report broken': 'Raportează defect',
  'Confirm working': 'Confirmă că merge',
  'Couldn\'t submit. Try again.': 'Trimiterea nu a reușit. Încearcă din nou.',

  // --- Ticket offices
  'Ticket office': 'Casă de bilete',
  'Ticket machine': 'Automat de bilete',
  'Opening hours': 'Program',
  'Opening hours unavailable': 'Program indisponibil',
  'Closed': 'Închis',
  'Open 24 hours': 'Deschis non-stop',
  'Open now · 24 hours': 'Deschis acum · non-stop',
  'Open now · until {time}': 'Deschis acum · până la {time}',
  'Closed · opens today at {time}': 'Închis · se deschide azi la {time}',
  'Closed · opens {when} at {time}': 'Închis · se deschide {when} la {time}',
  'See opening hours': 'Vezi programul',
  'Wheelchair accessible': 'Acces pentru scaun rulant',
  'Yes': 'Da',
  'Monday to Friday': 'Luni până vineri',
  'Saturday': 'Sâmbătă',
  'Sunday': 'Duminică',
  'Monday': 'Luni',
  'Tuesday': 'Marți',
  'Wednesday': 'Miercuri',
  'Thursday': 'Joi',
  'Friday': 'Vineri',
  'tomorrow': 'mâine',
  'on Monday': 'luni',
  'on Tuesday': 'marți',
  'on Wednesday': 'miercuri',
  'on Thursday': 'joi',
  'on Friday': 'vineri',
  'on Saturday': 'sâmbătă',
  'on Sunday': 'duminică',
  ' · today': ' · azi',

  // --- Map page
  'All': 'Toate',
  'Metro': 'Metrou',
  'Tram': 'Tramvai',
  'Trolley': 'Troleibuz',
  'Bus': 'Autobuz',
  'Tickets': 'Bilete',
  'Scroll through the filters': 'Derulează filtrele',
  'Find my location': 'Găsește-mi locația',
  'Centre map on my location': 'Centrează harta pe locația mea',
  'Location works only on the app’s https address.':
    'Localizarea merge doar pe adresa https a aplicației.',
  'Couldn’t find your location. Check that Location is on, then try again.':
    'Nu ți-am găsit locația. Verifică dacă Localizarea e pornită și încearcă din nou.',
  'Location is blocked. Turn on Settings › Privacy & Security › Location Services › Safari Websites, then allow this site.':
    'Localizarea e blocată. Pornește Configurări › Confidențialitate și securitate › Servicii de localizare › Site-uri web Safari, apoi permite acest site.',
  'Location is blocked. Turn on Safari in System Settings › Privacy & Security › Location Services, then allow this site.':
    'Localizarea e blocată. Pornește Safari în Configurări sistem › Confidențialitate și securitate › Servicii de localizare, apoi permite acest site.',
  'Location is blocked. Allow it for this site in the browser’s settings.':
    'Localizarea e blocată. Permite-o pentru acest site din setările browserului.',

  // --- Lines page
  'Rail': 'Tren',
  'Trams': 'Tramvaie',
  'Trolleybuses': 'Troleibuze',
  'Buses': 'Autobuze',
  'Other': 'Altele',
  '{n} routes, search by number': '{n:de} linii, caută după număr',
  'Search line number': 'Caută numărul liniei',
  'Failed to load lines. {error}': 'Liniile nu au putut fi încărcate. {error}',
  'No matching lines': 'Nicio linie găsită',
  'Try a different number or clear the search.': 'Încearcă alt număr sau șterge căutarea.',

  // --- Line detail page
  'Loading route…': 'Se încarcă traseul…',
  'Fetching route shape…': 'Se încarcă traseul pe hartă…',
  'Couldn’t load route': 'Traseul nu a putut fi încărcat',
  '{n} vehicles live · {stops} stops': '{n:de} vehicule în circulație · {stops:de} stații',
  '{n} vehicle live · {stops} stops': '{n} vehicul în circulație · {stops:de} stații',
  '{n} stops · timetable only': '{n:de} stații · doar orar',
  '{stops} stops · no live positions': '{stops:de} stații · fără poziții în timp real',
  '{stops} stops · loading vehicles…': '{stops:de} stații · se încarcă vehiculele…',
  'STB isn’t sending live positions right now, so no vehicles are shown. They’ll come back by themselves.':
    'STB nu trimite acum pozițiile în timp real, așa că nu apar vehicule. Revin de la sine.',
  'STB isn’t sending live positions right now. Vehicles are shown where they were at {time}.':
    'STB nu trimite acum pozițiile în timp real. Vehiculele apar unde erau la {time}.',
  'STB isn’t sending every vehicle’s position right now. Some may be missing.':
    'STB nu trimite acum pozițiile tuturor vehiculelor. Unele pot lipsi.',
  'Both': 'Ambele',
  'Show both directions': 'Arată ambele sensuri',
  'Show every direction': 'Arată toate direcțiile',
  'Toward {name}': 'Spre {name}',
  'Line {name} is running normally.': 'Linia {name} circulă normal.',
  '{n} alert on line {name}': '{n} anunț pe linia {name}',
  '{n} alerts on line {name}': '{n:de} anunțuri pe linia {name}',
  'Hide': 'Ascunde',
  'Show': 'Arată',
  'Polyline': 'Traseu',
  'Stops': 'Stații',
  'Vehicles': 'Vehicule',
  'degraded': 'degradat',
  'no data': 'fără date',

  // --- Alerts page
  'Couldn’t reach the alerts feed.': 'Fluxul de anunțuri nu poate fi accesat.',
  'Fetching from STB…': 'Se preiau datele de la STB…',
  'All systems running normally.': 'Totul funcționează normal.',
  'STB isn’t sending alerts right now.': 'STB nu trimite anunțuri acum.',
  'STB isn’t sending alerts right now': 'STB nu trimite anunțuri acum',
  'Its feed has been empty since {time}, so there may be disruptions it isn’t reporting.':
    'Fluxul e gol din {time}, deci pot exista perturbări pe care nu le anunță.',
  '{n} active alert': '{n} anunț activ',
  '{n} active alerts': '{n:de} anunțuri active',
  ' · just updated': ' · tocmai actualizat',
  'No active alerts': 'Niciun anunț activ',
  'The STB feed shows no service disruptions right now.':
    'Fluxul STB nu semnalează nicio perturbare în acest moment.',

  // --- AC report page
  'Report AC status': 'Raportează starea AC',
  'Help others know what to expect': 'Ajută-i pe ceilalți să știe la ce să se aștepte',
  'Rode a vehicle with broken AC, or one that turned out to be working despite an earlier report? Drop the fleet number here. Each report is a vote: the AC badge follows what most people said in the last few days, newer reports count more, and each device counts once per vehicle.':
    'Ai călătorit cu un vehicul cu AC-ul defect sau cu unul care funcționa, deși fusese raportat defect? Scrie numărul de parc aici. Fiecare raport e un vot: eticheta AC urmează ce au spus cei mai mulți în ultimele zile, rapoartele noi contează mai mult și fiecare dispozitiv contează o singură dată pentru un vehicul.',
  'That\'s a lot of reports for one hour. Try again later.': 'Sunt prea multe rapoarte într-o oră. Încearcă din nou mai târziu.',
  'We don’t know a vehicle numbered {fleet}. Check the number; you can still report it.':
    'Nu știm de un vehicul cu numărul {fleet}. Verifică numărul; îl poți raporta oricum.',
  'Shared with other servers:': 'Partajat cu alte servere:',
  'yes': 'da',
  'no': 'nu',
  'AC reports from other servers': 'Rapoarte AC de pe alte servere',
  'AC reports from other servers are off': 'Rapoartele AC de pe alte servere sunt oprite',
  'Hide this for good? You will only see AC reports made on this server, not the ones people make on other OpenTB servers.':
    'Ascunzi mesajul definitiv? Vei vedea doar rapoartele AC făcute pe acest server, nu și pe cele făcute pe alte servere OpenTB.',
  'Hide it': 'Ascunde-l',
  'Keep showing it': 'Lasă-l afișat',
  'This server only counts AC reports made on it. To also get reports from other OpenTB servers, run this in the folder where OpenTB is installed:':
    'Acest server numără doar rapoartele AC făcute pe el. Ca să primești și rapoarte de pe alte servere OpenTB, rulează asta în folderul în care e instalat OpenTB:',
  'Copy': 'Copiază',
  'Copied': 'Copiat',
  'It turns on sharing through public Nostr relays: this server publishes a signed summary of its AC votes and reads those of the servers you trust (their keys go in NOSTR_TRUSTED_KEYS in .env). Only vehicle numbers and vote totals are shared, never anything about who reported.':
    'Pornește partajarea prin releuri Nostr publice: acest server publică un rezumat semnat al voturilor AC și le citește pe ale serverelor în care ai încredere (cheile lor se pun în NOSTR_TRUSTED_KEYS din .env). Se trimit doar numerele vehiculelor și totalurile voturilor, niciodată ceva despre cine a raportat.',
  'This server’s key:': 'Cheia acestui server:',
  'AC reports': 'Rapoarte AC',
  'Your device’s name': 'Numele dispozitivului tău',
  'Server address': 'Adresa serverului',
  'App updates': 'Actualizări aplicație',
  'App version {v}': 'Versiunea aplicației {v}',
  'Updates download and install inside the app.': 'Actualizările se descarcă și se instalează în aplicație.',
  'Check for updates': 'Caută actualizări',
  'Update to {v}': 'Actualizează la {v}',
  'Checking…': 'Se verifică…',
  'Couldn’t check for updates. Check your connection and try again.': 'Nu am putut verifica actualizările. Verifică conexiunea și încearcă din nou.',
  'Downloading the update at the top of the screen. You can keep using OpenTB meanwhile; Android may ask you to confirm it.':
    'Actualizarea se descarcă în partea de sus a ecranului. Poți folosi OpenTB între timp; Android s-ar putea să-ți ceară confirmarea.',
  'This version of the app can’t download it by itself: install the new APK by hand once, and later updates happen right here.':
    'Această versiune a aplicației n-o poate descărca singură: instalează o dată noul APK de mână, iar actualizările următoare se fac chiar aici.',
  'Version {v} is available.': 'Versiunea {v} este disponibilă.',
  'You have the latest version.': 'Ai cea mai nouă versiune.',
  'The home network and internet addresses this app connects to.': 'Adresele de acasă și de internet la care se conectează aplicația.',
  'Change': 'Schimbă',
  'Changes the logo in the app and on your home screen. The home-screen icon changes when you leave the app.': 'Schimbă logo-ul din aplicație și de pe ecranul principal. Iconița de pe ecranul principal se schimbă când ieși din aplicație.',
  'Changes the logo in the app and on your home screen. The home-screen icon changes when OpenTB restarts.':
    'Schimbă logo-ul din aplicație și de pe ecranul principal. Iconița de pe ecranul principal se schimbă când OpenTB repornește.',
  'Changes the logo in the app right away. iPhones keep the home-screen icon OpenTB had when it was added: to change it, remove OpenTB from the Home Screen and add it again (Share, then Add to Home Screen).':
    'Schimbă logo-ul din aplicație imediat. iPhone-ul păstrează iconița pe care OpenTB o avea când a fost adăugat: ca s-o schimbi, scoate OpenTB de pe ecranul principal și adaugă-l din nou (Partajează, apoi Adaugă pe ecranul principal).',
  'Changes the logo in the app right away. Chrome changes the home-screen icon by itself the next time it checks OpenTB, usually within a day of opening it, and may ask you first.':
    'Schimbă logo-ul din aplicație imediat. Chrome schimbă singur iconița de pe ecranul principal data viitoare când verifică OpenTB, de obicei într-o zi de când îl deschizi, și te poate întreba înainte.',
  'The home-screen icon changes when OpenTB restarts.': 'Iconița de pe ecranul principal se schimbă când OpenTB repornește.',
  'Restart OpenTB': 'Repornește OpenTB',
  'e.g. Andrei’s phone': 'ex. Telefonul lui Andrei',
  'Type your device’s name above to send a report.': 'Scrie mai sus numele dispozitivului ca să trimiți un raport.',
  'Type your device’s name to see its reports': 'Scrie numele dispozitivului ca să-i vezi rapoartele',
  'Reports from {name}': 'Rapoarte de pe {name}',
  'All reports on this server': 'Toate rapoartele de pe acest server',
  'Tap to see them': 'Atinge ca să le vezi',
  'No reports yet': 'Niciun raport încă',
  '{n} report': '{n} raport',
  '{n} reports': '{n:de} rapoarte',
  'The newest {n} of {total}': 'Ultimele {n} din {total}',
  'Couldn’t load the reports': 'Rapoartele nu au putut fi încărcate',
  'before device names': 'dinainte de numele dispozitivelor',
  'AC working': 'AC funcțional',
  'Vehicle {fleet}': 'Vehiculul {fleet}',
  'on, reconnecting to the relays…': 'pornit, se reconectează la releuri…',
  'on, connecting…': 'pornit, se conectează…',
  'This server only shows AC reports made on it. Ask whoever runs it to turn on sharing with other OpenTB servers to see more.':
    'Acest server arată doar rapoartele AC făcute pe el. Roagă-l pe cel care îl administrează să pornească partajarea cu alte servere OpenTB ca să vezi mai multe.',
  'Remind me in 24 hours': 'Amintește-mi peste 24 de ore',
  'Don’t show again': 'Nu mai arăta',
  'Where do I find this number?': 'Unde găsesc acest număr?',
  'next to the picture': 'lângă poză',
  'Inside': 'Înăuntru',
  'above the driver or by the doors': 'deasupra șoferului sau lângă uși',
  'Outside': 'Afară',
  'by the front door and on the back': 'lângă ușa din față și în spate',
  'Not the plate, not the line.': 'Nu numărul de înmatriculare, nu linia.',
  'Vehicle ID': 'Număr vehicul',
  'e.g. 4521': 'ex. 4521',
  'Enter a vehicle ID first.': 'Introdu mai întâi numărul vehiculului.',
  'Reported broken. Thanks!': 'Raportat ca defect. Mulțumim!',
  'Confirmed working. Thanks!': 'Confirmat ca funcțional. Mulțumim!',
  'That doesn\'t look like a valid vehicle number.': 'Acesta nu pare un număr de vehicul valid.',
  'Request rejected (too large).': 'Cerere respinsă (prea mare).',

  // --- Not found
  'Page not found': 'Pagina nu a fost găsită',
  'This address does not lead anywhere in OpenTB.': 'Această adresă nu duce nicăieri în OpenTB.',
  'Back to the map': 'Înapoi la hartă',

  // --- Settings page
  'Saved on this device': 'Salvate pe acest dispozitiv',
  'Data source': 'Sursa datelor',
  'Live = real GPS only. Schedule = timetable only. Both = the richest view.':
    'În timp real = doar GPS. Orar = doar orarul. Ambele = cele mai complete informații.',
  'Vehicles per line': 'Vehicule pe linie',
  'How many upcoming arrivals to show under each line at a stop. Live entries fill first.':
    'Câte sosiri să apară sub fiecare linie într-o stație. Cele în timp real au prioritate.',
  'Map vehicles per line': 'Vehicule pe hartă, pe linie',
  'When a stop is selected, how many live vehicles per line to plot on the map. 0 disables the overlay entirely. Capped by the panel setting above.':
    'Când o stație e selectată, câte vehicule în timp real să apară pe hartă pentru fiecare linie. 0 dezactivează complet afișarea. Limitat de setarea de mai sus.',
  'Look-ahead window': 'Interval de căutare',
  'How far into the future arrivals can surface, night lines included. A shorter window keeps the panel to what is about to happen.':
    'Cât de departe în viitor pot apărea sosirile, inclusiv ale liniilor de noapte. Un interval scurt păstrează în panou doar ce urmează imediat.',
  'Appearance': 'Aspect',
  'Theme': 'Temă',
  'Dark': 'Întunecat',
  'Light': 'Luminos',
  'AMOLED': 'AMOLED',
  'Dark is the default. Light swaps the palette and lightens the map. AMOLED drops the same dark palette onto true black, which saves power on OLED phone screens.':
    'Întunecat este varianta implicită. Luminos schimbă paleta și luminează harta. AMOLED așază aceeași paletă întunecată pe negru pur, ceea ce consumă mai puțin pe ecranele OLED.',
  'Language': 'Limbă',
  'Language of the interface.': 'Limba interfeței.',
  'Use the device language': 'Folosește limba dispozitivului',
  'Romanian if your phone or browser is set to Romanian, English otherwise. Picking a language above turns this off.':
    'Română dacă telefonul sau browserul e în română, altfel engleză. Dacă alegi o limbă mai sus, opțiunea se oprește.',
  'App logo': 'Logo-ul aplicației',
  'Changes the logo in the app and the browser tab right away. The home-screen icon uses the logo chosen when you install the app; reinstall to change it.':
    'Schimbă imediat logo-ul din aplicație și din fila browserului. Pictograma de pe ecranul principal folosește logo-ul ales la instalare; reinstalează aplicația ca să o schimbi.',
  'A · Black, green O': 'A · Negru, O verde',
  'B · Green, white O': 'B · Verde, O alb',
  'C · White, black O': 'C · Alb, O negru',
  'D · Black, white O': 'D · Negru, O alb',
  'In-app logo': 'Logo-ul din aplicație',
  'Home-screen icon': 'Pictograma de pe ecranul principal',
  'In the app': 'În aplicație',
  'Home screen': 'Ecran principal',
  'Smooth vehicle movement': 'Mișcare lină a vehiculelor',
  'Live vehicles glide to each new position instead of jumping when the data refreshes.':
    'Vehiculele alunecă spre noua poziție în loc să sară atunci când datele se reîmprospătează.',
  'Debug': 'Depanare',
  'Show data source overlay': 'Arată sursa datelor pe hartă',
  'Floating badge in the corner of the map showing whether the polyline, stops, and vehicles came from info.stb or from a GTFS fallback.':
    'O etichetă în colțul hărții care arată dacă traseul, stațiile și vehiculele vin de la info.stb sau din rezerva GTFS.',
  'About': 'Despre',
  'Version': 'Versiune',
  'Search settings': 'Caută în setări',
  '{n} results': '{n:de} rezultate',
  'No setting matches “{q}”.': 'Nicio setare nu se potrivește cu „{q}”.',
  'Server version': 'Versiunea serverului',
  'App version': 'Versiunea aplicației',
  'Map data': 'Datele hărții',
  'Weather data': 'Date meteo',
  'Lineage': 'Inspirație',
  'Inspired by NexTB': 'Inspirat de NexTB',
  'Independent project': 'Proiect independent',
  'OpenTB is an independent project. It is not an official STB app and is not affiliated with STB.':
    'OpenTB este un proiect independent. Nu este o aplicație oficială STB și nu este afiliat cu STB.',
  'Some of the vehicle pictograms in the app are graphic elements created by STB and taken from STB, one of them repainted. The others were drawn for OpenTB.':
    'O parte dintre pictogramele vehiculelor din aplicație sunt elemente grafice realizate de STB și preluate de la STB, una dintre ele recolorată. Celelalte au fost desenate pentru OpenTB.',
  'The live data API does not belong to STB. It is developed and run by TPBI (Asociatia de Dezvoltare Intercomunitara Zona Metropolitana Bucuresti) through maps.mo-bi.ro.':
    'API-ul cu date în timp real nu aparține STB. Este dezvoltat și administrat de TPBI (Asociația de Dezvoltare Intercomunitară Zona Metropolitană București), prin platforma maps.mo-bi.ro.',
  'Following the written reply from STB, no. 14310 of 26 May 2026.':
    'Conform răspunsului scris al STB, nr. 14310 din 26 mai 2026.',
  'Decrease': 'Scade',
  'Increase': 'Crește',
  'Data source debug overlay': 'Afișaj de depanare pentru sursa datelor',
  'Debug · data source': 'Depanare · sursa datelor',
  'unknown': 'necunoscut',

  // --- Deviation tags
  'Confirmed deviated': 'Deviere confirmată',
  'Likely deviated': 'Probabil deviată',
  'Confirmed back to normal': 'Revenire confirmată',
  'Likely back to normal': 'Probabil revenită',

  // --- Map attribution
  'Transit data: {sources}': 'Date de transport: {sources}',
  'Weather: {source}': 'Vremea: {source}',

  // --- Stop search
  'Search stops': 'Caută stații',
  'Search for a stop': 'Caută o stație',
  'Recent stops': 'Stații recente',
  'Did you mean {name}?': 'Ai vrut să scrii {name}?',
  'No stop matches “{q}”': 'Nicio stație nu se potrivește cu „{q}”',
  '{n} stops': '{n:de} stații',
  'Back to results': 'Înapoi la rezultate',
  'Pick the stop for your direction': 'Alege stația pentru direcția ta',
  'Stop {id}': 'Stația {id}',
  '{km} km {dir} of the centre': '{km} km {dir} de centru',

  // --- Favourite stops
  'Favourite stops': 'Stații favorite',
  'Go to {name}': 'Mergi la {name}',
  'No favourite stops yet': 'Nicio stație favorită încă',
  'Open a stop and tap the star next to its name to save it here.': 'Deschide o stație și apasă steaua de lângă numele ei ca s-o salvezi aici.',
  'Add to favourites': 'Adaugă la favorite',
  'Remove from favourites': 'Scoate din favorite',
  'Save these stops to favourites': 'Salvează aceste stații la favorite',
  'Remove these stops from favourites': 'Scoate aceste stații din favorite',
  'Stops open together': 'Stații deschise împreună',
  '{n} stops open together': '{n} stații deschise împreună',
  'info.stb is down. Showing timetables.': 'info.stb nu răspunde. Afișăm orarele.',
  'Attach files': 'Atașează fișiere',
  'Up to 10 MB': 'Până la 10 MB',
  '{used} of 10 MB': '{used} din 10 MB',
  'Files can be 10 MB in all.': 'Fișierele pot avea cel mult 10 MB în total.',
  'Remove {name}': 'Elimină {name}',
  'Couldn’t open': 'Nu s-a deschis',
  'Add stop': 'Adaugă stație',
  'Other stops here ({n})': 'Alte stații de aici ({n})',
  'Up to {n} stops can be open at once.': 'Pot fi deschise cel mult {n} stații deodată.',
  'On the map': 'Pe hartă',
  'Show on map': 'Arată pe hartă',
  'Close {name}': 'Închide {name}',
  'Tap a stop to add it': 'Atinge o stație ca s-o adaugi',
  'Several stops at once': 'Mai multe stații deodată',
  'Open a stop, then tap “Other stops here”: the rest of its station opens too, nearest first.':
    'Deschide o stație, apoi atinge „Alte stații de aici”: se deschid și celelalte stații de acolo, cele mai apropiate întâi.',
  'Or tap “Add stop”, then any other stop on the map.':
    'Sau atinge „Adaugă stație”, apoi orice altă stație de pe hartă.',
  'Up to 4 stops show one under the other, each with its own arrivals. The map shows the vehicles of the one marked “On the map”; tap another stop’s name to switch.':
    'Până la 4 stații apar una sub alta, fiecare cu sosirile ei. Harta arată vehiculele celei marcate „Pe hartă”; atinge numele altei stații ca să treci la ea.',
  'Tap the star to save them together. The star at the top of the map opens them all again.':
    'Atinge steaua ca să le salvezi împreună. Steaua din partea de sus a hărții le deschide pe toate din nou.',
  'Handy when changing lines: see the stop you get off at and the one you change to.':
    'Util când schimbi linia: vezi stația unde cobori și cea unde schimbi.',
  'The × beside a stop’s name closes only that stop.':
    '× de lângă numele unei stații închide doar acea stație.',

  // --- Stop arrivals panel
  'Operated by {name}': 'Operată de {name}',
  'Hide vehicles': 'Ascunde vehiculele',
  'Show vehicles': 'Arată vehiculele',
  '{distance} away': 'la {distance}',
  'Registration plate': 'Număr de înmatriculare',
  '{n} more on the line page': 'încă {n:de} pe pagina liniei',
  'Back to normal since {time}': 'Circulă normal de la {time}',
  'Line warnings': 'Avertizări pe linii',
  'Every vehicle detail': 'Toate detaliile vehiculului',
  'Where there is room, vehicle cards show every detail, even with no data: Unknown AC, unknown passengers, unknown plate. On small screens, or with this off, they show only what is known.':
    'Unde e loc, cardurile vehiculelor arată toate detaliile, chiar și fără date: AC necunoscut, călători necunoscuți, număr necunoscut. Pe ecrane mici, sau cu opțiunea oprită, arată doar ce se știe.',
  'Unknown plate': 'Număr necunoscut',
  'Passengers on board not known': 'Nu se știe câți călători sunt la bord',
  'Unknown model': 'Model necunoscut',
  'Filled in for you: {line} #{fleet} is right next to you. Check it matches the number inside the vehicle.':
    'Completat pentru tine: {line} #{fleet} e chiar lângă tine. Verifică dacă e numărul din interiorul vehiculului.',
  'Filled in for you: {line} #{fleet} was arriving at the stop you were watching. Check it matches the number inside the vehicle.':
    'Completat pentru tine: {line} #{fleet} sosea în stația pe care o urmăreai. Verifică dacă e numărul din interiorul vehiculului.',
  'Filled in for you: {line} #{fleet} was right next to you on the line you were following. Check it matches the number inside the vehicle.':
    'Completat pentru tine: {line} #{fleet} era chiar lângă tine pe linia pe care o urmăreai. Verifică dacă e numărul din interiorul vehiculului.',
  'Not this one': 'Nu e acesta',
  'Is this the right vehicle number?': 'E acesta numărul corect al vehiculului?',
  'Beyond InfoTB':
    'Dincolo de InfoTB',
  'What only OpenTB does, and how to use it':
    'Ce face doar OpenTB și cum îl folosești',
  'A tour of what only OpenTB does, with pictures':
    'Un tur, cu imagini, al lucrurilor pe care le face doar OpenTB',
  'InfoTB plans your trips and shows each line’s vehicles. OpenTB adds what follows. Tap one to go straight to it.':
    'InfoTB îți planifică drumul și arată vehiculele fiecărei linii. OpenTB adaugă ce urmează. Atinge una ca să mergi direct la ea.',
  'Good to know':
    'Bine de știut',
  'Screenshots from OpenTB itself; live data changes all the time, so yours will look a little different.':
    'Capturi din OpenTB; datele live se schimbă tot timpul, așa că la tine vor arăta puțin altfel.',
  'Vehicles coming to your stop':
    'Vehiculele care vin spre stația ta',
  'Tap a stop on the map, or find it with the search.':
    'Atinge o stație pe hartă sau caut-o.',
  'The vehicles on their way there show up on the map, each with the stretch of route it still has to drive.':
    'Vehiculele care vin spre ea apar pe hartă, fiecare cu bucata de traseu pe care o mai are de parcurs.',
  'The map follows them as they come. Move it yourself and it stays where you put it.':
    'Harta le urmărește cât se apropie. Dacă o muți tu, rămâne unde ai lăsat-o.',
  'Each vehicle, and its route, carries its line number; lines of one colour get different shades.':
    'Fiecare vehicul și traseul lui poartă numărul liniei; liniile de aceeași culoare primesc nuanțe diferite.',
  'Tap a vehicle on the map to see its details.':
    'Atinge un vehicul pe hartă ca să-i vezi detaliile.',
  'Settings, Arrivals: turn this off, or pick how many vehicles per line to show.':
    'Setări, Sosiri: dezactivează-le sau alege câte vehicule pe linie să apară.',
  'Know your vehicle before it arrives':
    'Află ce vehicul vine, înainte să ajungă',
  'Every live arrival shows the vehicle: its model, fleet number, plate and how far away it is.':
    'Fiecare sosire live arată vehiculul: modelul, numărul de parc, numărul de înmatriculare și cât de departe e.',
  'The snowflake tells you about its air conditioning: has AC, no AC, or confirmed working or reported broken by other riders.':
    'Fulgul îți spune de aerul condiționat: are, nu are, sau confirmat funcțional ori raportat defect de alți călători.',
  'The person icon shows how many passengers are on board, on vehicles that count them.':
    'Omulețul arată câți călători sunt la bord, la vehiculele care îi numără.',
  'Report the AC':
    'Raportează aerul condiționat',
  'Open the AC tab at the bottom.':
    'Deschide tabul AC din partea de jos.',
  'Reports go out under your device’s name, asked for when you first open the app. A device can report the same vehicle twice a day, and send 20 reports a day in all.':
    'Rapoartele pleacă sub numele dispozitivului tău, cerut când deschizi prima dată aplicația. Un dispozitiv poate raporta același vehicul de două ori pe zi și poate trimite 20 de rapoarte pe zi în total.',
  'Type the vehicle’s number: it is on the vehicle, and on its card in the arrivals.':
    'Scrie numărul vehiculului: e pe vehicul și pe cardul lui din sosiri.',
  'Tap whether the AC works or is broken. Everyone sees it on that vehicle.':
    'Alege dacă aerul condiționat merge sau e defect. Toată lumea vede asta la acel vehicul.',
  'A time for every vehicle':
    'Un timp pentru fiecare vehicul',
  'STB gives live times for about three vehicles per line. OpenTB times the others from where they are, marked “estimated”.':
    'STB dă timpi live pentru cam trei vehicule pe linie. OpenTB îi calculează pe ceilalți după poziția lor, marcați „estimat”.',
  'When you open a stop, its timetable shows at once; the live times replace it a few seconds later.':
    'Când deschizi o stație, orarul ei apare imediat; timpii live îl înlocuiesc după câteva secunde.',
  'Estimated times follow STB’s own running times. Like STB’s, they do not know about traffic.':
    'Timpii estimați urmează timpii de parcurs ai STB. Ca și ai STB, nu țin cont de trafic.',
  'One mode at a stop':
    'Un singur mijloc de transport într-o stație',
  'A stop served by several modes, or several metro lines, sends out a badge for each once there is room on the map.':
    'O stație cu mai multe mijloace de transport sau mai multe magistrale de metrou scoate câte o insignă pentru fiecare, când e loc pe hartă.',
  'Tap a badge to see only that mode’s, or that metro line’s, arrivals.':
    'Atinge o insignă ca să vezi doar sosirile acelui mijloc de transport sau ale acelei magistrale.',
  'Tap the × on the chip in the arrivals to see everything again.':
    'Atinge × de pe eticheta din sosiri ca să vezi din nou tot.',
  'The metro on the same map':
    'Metroul pe aceeași hartă',
  'Metro stations wear the colours of their lines, one band for each line that stops there.':
    'Stațiile de metrou poartă culorile magistralelor, câte o bandă pentru fiecare magistrală care oprește acolo.',
  'Tap a station for its next trains, the same way as any stop.':
    'Atinge o stație ca să vezi următoarele trenuri, ca la orice stație.',
  'The Metro filter at the bottom of the map shows only the metro.':
    'Filtrul Metrou din josul hărții arată doar metroul.',
  'Weather at a glance':
    'Vremea dintr-o privire',
  'The next hours of weather sit at the top right of the map.':
    'Vremea pentru următoarele ore e în dreapta sus pe hartă.',
  'Tap them to open your phone’s weather app.':
    'Atinge-o ca să deschizi aplicația de vreme a telefonului.',
  'Settings, Map: choose up to 12 hours, or 0 to hide it. When they do not all fit, slide them sideways.':
    'Setări, Hartă: alege până la 12 ore sau 0 ca s-o ascunzi. Când nu încap toate, glisează-le în lateral.',
  'Warnings that clear themselves':
    'Avertizări care dispar singure',
  'A line with a problem (blocked, diverted) shows an orange warning in the arrivals, for as long as it lasts.':
    'O linie cu o problemă (blocată, deviată) are o avertizare portocalie în sosiri, cât timp durează.',
  'When STB says it runs normally again, the warning turns green and says since when.':
    'Când STB anunță că circulă din nou normal, avertizarea devine verde și arată de când.',
  'A while later it goes away by itself. A new problem on the line replaces it straight away.':
    'După o vreme dispare singură. O problemă nouă pe linie o înlocuiește imediat.',
  'Settings, Arrivals, Line warnings: choose how many hours (0 to 24) they stay.':
    'Setări, Sosiri, Avertizări pe linii: alege câte ore (de la 0 la 24) rămân.',
  'Paying on board, step by step':
    'Plata în vehicul, pas cu pas',
  'Tap the ticket button on the map.':
    'Atinge butonul de bilete de pe hartă.',
  'Open “Buy your ticket on board”.':
    'Deschide „Cumpără bilet din vehicul”.',
  'Pick the machine you see in the vehicle, yellow or orange, and follow the pictures.':
    'Alege aparatul pe care îl vezi în vehicul, galben sau portocaliu, și urmează imaginile.',
  'Open a stop and tap its star to save it.':
    'Deschide o stație și atinge steaua ca s-o salvezi.',
  'The star at the top of the map lists your stops. Tap one to open it.':
    'Steaua din partea de sus a hărții îți arată stațiile. Atinge una ca s-o deschizi.',
  'More map, less panel':
    'Mai multă hartă, mai puțin panou',
  'On a phone, swipe the arrivals down to fold them to their header. Swipe up, or tap the handle, to bring them back.':
    'Pe telefon, glisează sosirile în jos ca să rămână doar antetul. Glisează în sus sau atinge mânerul ca să revină.',
  'On a computer, drag the panel to the right, or use the arrow beside its star. Click the strip to bring it back.':
    'Pe calculator, trage panoul spre dreapta sau folosește săgeata de lângă stea. Dă clic pe bandă ca să revină.',
  'While vehicles are shown, the top bar steps aside on phones so the map has more room.':
    'Cât sunt afișate vehiculele, pe telefon bara de sus se ascunde ca harta să aibă mai mult loc.',
  'Show arrivals': 'Arată sosirile',
  'Minimise arrivals': 'Minimizează sosirile',
  'Vehicles and routes on the map': 'Vehicule și trasee pe hartă',
  'With a stop selected, show its approaching vehicles and the routes they take on the map, and follow them. Off, the map shows only the stop.':
    'Cu o stație selectată, arată pe hartă vehiculele care vin spre ea și traseele lor, și le urmărește. Dezactivat, harta arată doar stația.',
  'STB warnings on each line in the arrivals tab. A problem shows while it lasts, then for this long once it is solved; other notices for this long after they are posted. 0 turns them off there; the Alerts tab still lists them all.':
    'Avertizările STB de pe fiecare linie, în tabul de sosiri. O problemă apare cât durează, apoi încă atât după ce s-a rezolvat; celelalte anunțuri, atât după ce au fost publicate. 0 le ascunde acolo; tabul Alerte le arată în continuare pe toate.',
  'No AC data for this vehicle': 'Nu avem date despre AC pentru acest vehicul',
  'estimated': 'estimat',
  'OpenTB’s estimate from where the vehicle is: info.stb gives no time for it.':
    'Estimarea OpenTB după poziția vehiculului: info.stb nu dă un timp pentru el.',

  // --- Buying a ticket (TicketsPanel)
  'Back': 'Înapoi',
  'Buy a ticket': 'Cumpără bilet',
  'Points of sale': 'Puncte de vânzare',
  'Buy by SMS': 'Cumpără prin SMS',
  'Buy with 24pay': 'Cumpără prin 24pay',
  'Top up online': 'Încărcare online',
  'STB’s own app. Buy a 90-minute journey or a pass from 24 hours to 12 months. Pupils and students get their discounts once the app confirms their status.':
    'Aplicația STB. Cumperi o călătorie de 90 de minute sau un abonament de la 24 de ore la 12 luni. Elevii și studenții primesc reducerile după ce aplicația le confirmă statutul.',
  'A payment app STB works with, selling the same journeys and passes with no commission. You don’t need a transport card: the ticket is active as soon as it’s paid, with nothing to validate on board.':
    'O aplicație de plăți cu care lucrează STB, cu aceleași călătorii și abonamente, fără comision. Nu ai nevoie de card de transport: biletul e activ imediat după plată, fără validare în vehicul.',
  'Top up a personal STB Activ card on STB Online. Only passes already on the card can be renewed there; a new kind of pass has to be loaded at a sales point first.':
    'Reîncarcă un card STB Activ nominal pe STB Online. Acolo se pot reînnoi doar abonamentele aflate deja pe card; un tip nou de abonament se încarcă mai întâi la un punct de vânzare.',
  'Open STB Online': 'Deschide STB Online',
  'Tickets are sold by STB and its partners. OpenTB only points you to them and never handles payments.':
    'Biletele sunt vândute de STB și partenerii săi. OpenTB doar te trimite la ei și nu procesează nicio plată.',
  'All payment methods on stb.ro': 'Toate modalitățile de plată pe stb.ro',
  'Send the code by SMS to {number} before you board. The ticket is valid from the moment the confirmation SMS arrives.':
    'Trimite codul prin SMS la {number} înainte să urci. Biletul e valabil din momentul în care primești SMS-ul de confirmare.',
  'Tap a code: your SMS app opens with the message written, ready to send. Come back here afterwards to start the timer.':
    'Apasă pe un cod: se deschide aplicația de SMS cu mesajul scris, gata de trimis. Revino apoi aici ca să pornești cronometrul.',
  'Tap a code: OpenTB asks you first, then sends it from your phone and starts the timer. It never reads your messages.':
    'Apasă pe un cod: OpenTB te întreabă întâi, apoi îl trimite de pe telefon și pornește cronometrul. Nu îți citește niciodată mesajele.',

  // --- SMS tickets' timers (components/SmsTickets)
  '{d} d {h} h': '{d} z {h} h',
  '{h} h {m}': '{h} h {m}',
  'Tickets: {code} valid for {left}': 'Bilete: {code} valabil încă {left}',
  'Answer OpenTB’s question to send the SMS.': 'Răspunde la întrebarea OpenTB ca să trimiți SMS-ul.',
  'Sending the SMS…': 'Se trimite SMS-ul…',
  'The SMS wasn’t sent': 'SMS-ul nu a fost trimis',
  'Use the SMS app': 'Folosește aplicația de SMS',
  'No ticket started': 'Niciun bilet pornit',
  'You were back after {s} s, so the SMS was most likely not sent.': 'Te-ai întors după {s} s, deci cel mai probabil SMS-ul nu a fost trimis.',
  'I did send it': 'L-am trimis',
  'OK': 'OK',
  'Waiting for STB’s SMS': 'Se așteaptă SMS-ul de la STB',
  'It usually comes within a minute. Tap below when it arrives; the timer counts from when you went to send it.':
    'De obicei vine într-un minut. Apasă mai jos când ajunge; cronometrul numără din momentul în care ai mers să-l trimiți.',
  'It arrived': 'A ajuns',
  'It didn’t come': 'Nu a venit',
  'Did STB’s confirmation SMS arrive?': 'Ai primit SMS-ul de confirmare de la STB?',
  'OpenTB doesn’t read your messages. Tell it, and it shows how long the ticket is valid.':
    'OpenTB nu îți citește mesajele. Spune-i tu și îți arată cât timp mai e valabil biletul.',
  'Yes, start the timer': 'Da, pornește cronometrul',
  'Not yet': 'Încă nu',
  'I didn’t send it': 'Nu l-am trimis',
  'Sent. Now confirm it': 'Trimis. Acum confirmă',
  'Now confirm it': 'Acum confirmă',
  'STB replies asking you to confirm. Send {text} once its SMS arrives; the pass starts with that.':
    'STB răspunde și îți cere confirmarea. Trimite {text} după ce primești SMS-ul; abonamentul începe de atunci.',
  'Send {text}': 'Trimite {text}',
  'Write {text}': 'Scrie {text}',
  'The phone has no mobile signal right now.': 'Telefonul nu are semnal acum.',
  'The phone’s mobile network is off (airplane mode?).': 'Rețeaua mobilă a telefonului e oprită (modul avion?).',
  'Android blocked messages to {number}. Allow them when it asks, or use the SMS app.':
    'Android a blocat mesajele către {number}. Permite-le când te întreabă sau folosește aplicația de SMS.',
  'This device can’t send SMS.': 'Acest dispozitiv nu poate trimite SMS.',
  'Android couldn’t send it, so it never reached STB and no ticket was bought.':
    'Android nu l-a putut trimite, deci nu a ajuns la STB și nu s-a cumpărat niciun bilet.',
  'Counted from {time}, when your SMS reached STB.': 'Numărat de la {time}, când SMS-ul tău a ajuns la STB.',
  'Counted from {time}, when your phone sent the SMS.': 'Numărat de la {time}, când telefonul a trimis SMS-ul.',
  'Counted from {time}, when you went to send it.': 'Numărat de la {time}, când ai mers să-l trimiți.',
  'The real ticket may last a little longer, never less.': 'Biletul real poate ține puțin mai mult, niciodată mai puțin.',
  'Expired at {time}': 'A expirat la {time}',
  'Valid until {time}': 'Valabil până la {time}',
  'Time in STB’s SMS': 'Ora din SMS-ul STB',
  'Done': 'Gata',
  'Set the time from STB’s SMS': 'Pune ora din SMS-ul STB',
  'Remove': 'Șterge',
  'Android didn’t let OpenTB send SMS, so your SMS app opened instead. To let OpenTB send them: Settings › Apps › OpenTB › ⋮ › Allow restricted settings (on Android 15 and newer), then Permissions › SMS › Allow.':
    'Android nu i-a permis OpenTB să trimită SMS, așa că s-a deschis aplicația de SMS. Ca OpenTB să le poată trimite: Setări › Aplicații › OpenTB › ⋮ › Permite setările restricționate (pe Android 15 și mai nou), apoi Permisiuni › SMS › Permite.',
  'Write SMS {code} to {number}': 'Scrie SMS-ul {code} către {number}',
  'One journey': 'O călătorie',
  '90 minutes': '90 de minute',
  '24-hour pass': 'Abonament 24 de ore',
  '72-hour pass': 'Abonament 72 de ore',
  '7-day pass': 'Abonament 7 zile',
  '{price} EUR + VAT': '{price} EUR + TVA',
  'then send {text} to confirm': 'apoi trimite {text} pentru confirmare',
  'Valid on every bus, tram and trolleybus in Bucharest and Ilfov.': 'Valabil în toate autobuzele, tramvaiele și troleibuzele din București și Ilfov.',
  'Keep the confirmation SMS: ticket inspectors will ask for it.': 'Păstrează SMS-ul de confirmare: controlorii ți-l vor cere.',
  'The price is added to your phone bill or taken from prepaid credit. The SMS itself costs {price} EUR + VAT on Orange, Vodafone and Telekom and is free on Digi.':
    'Prețul apare pe factura de telefon sau se scade din creditul cartelei. SMS-ul costă {price} EUR + TVA în Orange, Vodafone și Telekom și e gratuit în Digi.',
  'Get it on {store}': 'Descarcă din {store}',

  // --- Paying on board (OnBoardGuide)
  'Buy your ticket on board': 'Cumpără bilet din vehicul',
  'How to use the yellow and orange machines, step by step': 'Cum folosești aparatele galbene și portocalii, pas cu pas',
  'Pay on board': 'Plata în vehicul',
  'Buses, trams and trolleybuses have one of these machines next to the doors. Only the yellow one takes bank cards.':
    'Autobuzele, tramvaiele și troleibuzele au unul dintre aceste aparate lângă uși. Doar cel galben primește carduri bancare.',
  'Yellow machine': 'Aparatul galben',
  'Bank card, phone, watch or STB card': 'Card bancar, telefon, ceas sau card STB',
  'Hold your card or phone flat on the card symbol.': 'Ține cardul sau telefonul lipit de simbolul pentru card.',
  'Wait for the green screen: “Călătorie plăcută!”. You have paid for one journey ({price}).':
    'Așteaptă ecranul verde: „Călătorie plăcută!”. Ai plătit o călătorie ({price}).',
  'It is valid 90 minutes on every bus, tram and trolleybus. Keep the same card or phone on you: the inspector checks that one.':
    'E valabilă 90 de minute în toate autobuzele, tramvaiele și troleibuzele. Păstrează la tine același card sau telefon: controlorul îl verifică pe acela.',
  'Paying for someone else? Press +, then hold your card on it again. Once for each person.':
    'Plătești și pentru altcineva? Apasă +, apoi ține din nou cardul lipit. Câte o dată pentru fiecare persoană.',
  'Red screen? The payment did not go through. Try again with another card or your phone.':
    'Ecran roșu? Plata nu a trecut. Încearcă din nou cu alt card sau cu telefonul.',
  'Orange machine': 'Aparatul portocaliu',
  'STB card only, no bank cards': 'Doar card STB, fără carduri bancare',
  'Hold your STB card flat over the round reader: half on it, half above it. Held like this, it is read at the first try.':
    'Ține cardul STB drept peste cititorul rotund: jumătate pe el, jumătate deasupra lui. Ținut așa, e citit din prima.',
  'Wait for the beep, the green light and “Călătorie plăcută!”.': 'Așteaptă semnalul sonor, lumina verde și mesajul „Călătorie plăcută!”.',
  'Travelling with others? Press 2, then hold your card on it again. Once for each person.':
    'Călătorești cu alții? Apasă 2, apoi ține din nou cardul lipit. Câte o dată pentru fiecare persoană.',
  'To see what is left on your card, press 1, then hold your card on it.':
    'Ca să vezi ce ți-a rămas pe card, apasă 1, apoi ține cardul lipit.',
  'No STB card? Pay with your bank card or phone on the yellow machine.':
    'N-ai card STB? Plătește cu cardul bancar sau cu telefonul la aparatul galben.',
  'Which machine do you see on board?': 'Ce aparat vezi în vehicul?',
  'Red screen with a long beep, saying “Repetați validarea la același validator”? The card was not read fully. Hold it again on the same machine, not another one, until it shows “Card deja validat”: then you have paid. Other red messages (card expired, transaction refused) mean a problem with the card: pay on the yellow machine instead.':
    'Ecran roșu cu un bip lung și mesajul „Repetați validarea la același validator”? Cardul nu a fost citit complet. Ține-l din nou pe același aparat, nu pe altul, până apare „Card deja validat”: atunci ai plătit. Alte mesaje roșii (card expirat, tranzacție refuzată) înseamnă o problemă cu cardul: plătește la aparatul galben.',
  'If you need it': 'Dacă ai nevoie',
  'Drawings by OpenTB, based on STB’s instructions.': 'Desene OpenTB, după instrucțiunile STB.',
  'STB’s own instructions': 'Instrucțiunile STB',

  // --- Map settings
  'Animate stop groups': 'Animează grupurile de stații',
  'The green circles fly apart as you zoom in and together as you zoom out. Turn off for the smoothest zooming on slower phones.':
    'Cercurile verzi se despart când mărești harta și se adună când o micșorezi. Dezactivează pentru cea mai fluidă mărire pe telefoanele mai lente.',

  // --- Weather strip on the map
  'Weather hours': 'Ore de vreme',
  'How many hours ahead the weather on the map shows, starting with the current one. 0 hides it.':
    'Câte ore arată vremea de pe hartă, începând cu ora curentă. 0 o ascunde.',
  'Off': 'Oprit',
  'Only {n} fit on this screen at once: slide the weather on the map to see the rest.':
    'Doar {n:de} încap odată pe acest ecran: glisează vremea de pe hartă ca să le vezi pe celelalte.',
  'Scroll through the weather hours': 'Derulează orele de vreme',
  'The screen space does not allow any hours here, so the weather is hidden.':
    'Spațiul de pe ecran nu permite nicio oră aici, așa că vremea e ascunsă.',
  '{n} h': '{n} h',
  'Weather in Bucharest: {summary}. Forecast by Open-Meteo. Opens your weather app':
    'Vremea în București: {summary}. Prognoză de la Open-Meteo. Deschide aplicația de vreme',
  'Forecast by Open-Meteo · tap to open your weather app': 'Prognoză de la Open-Meteo · apasă pentru aplicația de vreme',
  'Weather in Bucharest: {summary}. Forecast by Open-Meteo. Opens a forecast page':
    'Vremea în București: {summary}. Prognoză de la Open-Meteo. Deschide o pagină cu prognoza',
  'Forecast by Open-Meteo · tap for a forecast page': 'Prognoză de la Open-Meteo · apasă pentru o pagină cu prognoza',
  'Clear sky': 'Senin',
  'Mostly clear': 'Predominant senin',
  'Partly cloudy': 'Parțial noros',
  'Cloudy': 'Noros',
  'Fog': 'Ceață',
  'Drizzle': 'Burniță',
  'Rain': 'Ploaie',
  'Snow': 'Ninsoare',
  'Thunderstorm': 'Furtună',

  // --- Mode picked from a stop's badges on the map
  'Trams only': 'Doar tramvaie',
  'Trolleybuses only': 'Doar troleibuze',
  'Buses only': 'Doar autobuze',
  'Show all vehicle types': 'Arată toate tipurile de vehicule',
  'No trams approaching right now.': 'Niciun tramvai nu se apropie acum.',
  'No trolleybuses approaching right now.': 'Niciun troleibuz nu se apropie acum.',
  'No buses approaching right now.': 'Niciun autobuz nu se apropie acum.',
  '{line} only': 'Doar {line}',
  'No {line} trains approaching right now.': 'Niciun tren {line} nu se apropie acum.',

  // --- Settings → Notifications (favourite stops)
  'Notifications': 'Notificări',
  'A notification when a line serving one of your favourite stops is blocked or diverted, and when it runs normally again. Problems only leaves out the all-clear.':
    'O notificare când o linie care trece prin una dintre stațiile tale favorite e blocată sau deviată, și când circulă din nou normal. Doar probleme lasă deoparte confirmarea că totul e în regulă.',
  'Everything': 'Tot',
  'Problems only': 'Doar probleme',
  'On': 'Pornit',
  'Same as general': 'Ca setarea generală',
  'Route changes': 'Schimbări de traseu',
  'Also tell me about new routes, event diversions and other changes on those lines.':
    'Anunță-mă și despre trasee noi, devieri pentru evenimente și alte schimbări pe acele linii.',
  'Each stop': 'Fiecare stație',
  'At the stop': 'În stație',
  'Stops and lines': 'Stații și linii',
  'A notification when one of your lines, or a line serving one of your favourite stops, is blocked or diverted, and when it runs normally again. Problems only leaves out the all-clear.':
    'O notificare când una dintre liniile tale, sau o linie care trece prin una dintre stațiile tale favorite, e blocată sau deviată, și când circulă din nou normal. Doar probleme lasă deoparte confirmarea că totul e în regulă.',
  'Each line': 'Fiecare linie',
  '{n} followed lines, each with its own settings': '{n:de} linii urmărite, fiecare cu setările ei',
  'Tap the bell on a line in the Lines tab to follow it here.': 'Apasă clopoțelul unei linii din fila Linii ca s-o urmărești aici.',
  'Open Lines': 'Deschide Linii',
  'Unfollow': 'Nu mai urmări',
  'Line {id}': 'Linia {id}',
  'Notify me about line {line}': 'Anunță-mă despre linia {line}',
  'Stop notifications for line {line}': 'Oprește notificările pentru linia {line}',
  '{n} favourite stops, each with its own settings': '{n:de} stații favorite, fiecare cu setările ei',
  'Star a stop on the map to choose its notifications here.':
    'Marchează o stație cu steluță pe hartă ca să-i alegi notificările aici.',
  'Send a test': 'Trimite un test',
  'Sending… (up to 15 s)': 'Se trimite… (până la 15 s)',
  'The test was sent to the app and should show up in a few seconds. If you can’t see it, check that notifications for OpenTB are allowed in your phone’s settings and Do Not Disturb is off.':
    'Testul a fost trimis aplicației și ar trebui să apară în câteva secunde. Dacă nu-l vezi, verifică dacă notificările pentru OpenTB sunt permise în setările telefonului și dacă modul Nu deranja e oprit.',
  'Notifications are blocked for OpenTB. Allow them in your phone’s settings, under Apps › OpenTB › Notifications.':
    'Notificările sunt blocate pentru OpenTB. Permite-le din setările telefonului, la Aplicații › OpenTB › Notificări.',
  'Your browser received the test and created the notification. If you can’t see it, your system is hiding it: check that notifications for your browser are allowed in your system settings and Do Not Disturb is off.':
    'Browserul a primit testul și a creat notificarea. Dacă n-o vezi, sistemul o ascunde: verifică dacă notificările pentru browser sunt permise în setările sistemului și dacă modul Nu deranja e oprit.',
  'Your browser received the test but didn’t keep the notification. Notifications are probably paused in the browser: in Firefox, open Settings, search for “notifications” and make sure they aren’t paused, or restart Firefox.':
    'Browserul a primit testul, dar nu a păstrat notificarea. Probabil notificările sunt puse pe pauză în browser: în Firefox, deschide Setările, caută „notificări” și verifică să nu fie pe pauză, sau repornește Firefox.',
  'Your browser received the test but refused to show it: {error}': 'Browserul a primit testul, dar a refuzat să-l afișeze: {error}',
  'The server sent the test, but it never reached this browser. Press the button below to give this browser a fresh notification address and test again.':
    'Serverul a trimis testul, dar n-a ajuns niciodată în acest browser. Apasă butonul de mai jos ca browserul să primească o adresă nouă de notificare și să testeze din nou.',
  'Reset notifications and try again': 'Resetează notificările și încearcă din nou',
  'Notifications are blocked for OpenTB. Allow them in your browser or phone settings.':
    'Notificările sunt blocate pentru OpenTB. Permite-le din setările browserului sau ale telefonului.',
  'This browser cannot show notifications.': 'Acest browser nu poate afișa notificări.',
  'Could not turn notifications on. Try again in a moment.':
    'Notificările nu au putut fi pornite. Încearcă din nou peste puțin timp.',
  'No account. To reach you when the app is closed, our server keeps only an anonymous push address and these choices, and forgets them when you turn notifications off. On iPhone, add OpenTB to your Home Screen first.':
    'Fără cont. Ca să ajungă la tine și cu aplicația închisă, serverul păstrează doar o adresă anonimă de notificare și aceste alegeri, și le uită când oprești notificările. Pe iPhone, adaugă mai întâi OpenTB pe ecranul principal.',
};

const DICT: Record<Lang, Record<string, string>> = { en: {}, ro: RO };

// Romanian puts "de" between a count and its noun once the count ends
// above nineteen: 3 stații, 27 de stații, 101 stații, 120 de stații.
function needsDe(n: number): boolean {
  const last = Math.abs(Math.trunc(n)) % 100;
  return last === 0 || last > 19;
}

function fill(s: string, vars?: Record<string, string | number>): string {
  if (!vars) return s;
  return s.replace(/\{(\w+)(:de)?\}/g, (m, k: string, de?: string) => {
    if (!(k in vars)) return m;
    const v = vars[k];
    if (!de) return String(v);
    // A count already formatted ("1.600") is read without its separators.
    const n = typeof v === 'number' ? v : Number(String(v).replace(/[^\d-]/g, ''));
    return Number.isFinite(n) && needsDe(n) ? `${v} de` : String(v);
  });
}

export function translate(
  lang: Lang,
  key: string,
  vars?: Record<string, string | number>,
): string {
  return fill(DICT[lang]?.[key] ?? key, vars);
}

export type Translate = (key: string, vars?: Record<string, string | number>) => string;

// The device's language, as far as the app has it: the first of the
// browser's preferred languages that is Romanian or English (so a
// "de, ro" device gets Romanian); English when none is.
export function systemLang(): Lang {
  if (typeof navigator === 'undefined') return 'en';
  const prefs = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const tag of prefs) {
    // "ro-RO", "ro_RO" and a stray "ro;q=0.8" all count as ro.
    const base = (tag ?? '').toLowerCase().split(/[-_;]/)[0];
    if (base === 'ro' || base === 'en') return base;
  }
  return 'en';
}

export function resolveLang(pref: LanguagePref): Lang {
  return pref === 'system' ? systemLang() : pref;
}

// Changing the device's language while the app is open re-renders it.
function onSystemLangChange(cb: () => void): () => void {
  window.addEventListener('languagechange', cb);
  return () => window.removeEventListener('languagechange', cb);
}

export function useLang(): Lang {
  const pref = useSettings((s) => s.language);
  const system = useSyncExternalStore(onSystemLangChange, systemLang, () => 'en' as Lang);
  return pref === 'system' ? system : pref;
}

export function useT(): Translate {
  const lang = useLang();
  return useCallback(
    (key: string, vars?: Record<string, string | number>) => translate(lang, key, vars),
    [lang],
  );
}

export function useLocale(): string {
  return LOCALE[useLang()];
}

// Vehicle classes as they read in a sentence ("Tramvai", "Autobuz").
const CLASS_LABEL: Record<Lang, Record<VehicleClass, string>> = {
  en: {
    metro: 'Metro', rail: 'Rail', tram: 'Tram',
    trolleybus: 'Trolleybus', bus: 'Bus', unknown: 'Unknown',
  },
  ro: {
    metro: 'Metrou', rail: 'Tren', tram: 'Tramvai',
    trolleybus: 'Troleibuz', bus: 'Autobuz', unknown: 'Necunoscut',
  },
};

export function vehicleClassLabel(lang: Lang, cls: VehicleClass | string): string {
  const table = CLASS_LABEL[lang];
  const known = (cls as VehicleClass) in table ? (cls as VehicleClass) : null;
  if (known) return table[known];
  return cls ? cls[0].toUpperCase() + cls.slice(1) : '';
}

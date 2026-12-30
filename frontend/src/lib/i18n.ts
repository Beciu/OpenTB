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
  // --- Simple mode (components/SimpleHome)
  'Simple mode': 'Mod simplu',
  'Big text and only the basics: your stops and when the next bus comes. You can come back at any time.': 'Text mare și doar ce e important: stațiile tale și când vine următorul autobuz. Poți reveni oricând.',
  'When does my bus come?': 'Când vine autobuzul meu?',
  'Stops near me': 'Stații lângă mine',
  'Find a stop': 'Caută o stație',
  'My stops': 'Stațiile mele',
  'No saved stops yet. Open a stop and press “Save this stop”.': 'Nu ai salvat încă nicio stație. Deschide o stație și apasă „Salvează stația”.',
  'I can’t find where you are. Turn on Location on your phone, or use “Find a stop”.': 'Nu găsesc unde ești. Pornește Locația pe telefon sau folosește „Caută o stație”.',
  'Looking for you…': 'Caut unde ești…',
  '{m} m away': 'la {m} m',
  'Type the stop’s name': 'Scrie numele stației',
  'Saved in My stops': 'Salvată la Stațiile mele',
  'Save this stop': 'Salvează stația',
  'Nothing is coming to this stop soon.': 'Nu vine nimic în curând în această stație.',
  'The times update on their own.': 'Timpii se actualizează singuri.',
  'to {place}': 'spre {place}',
  'Full app': 'Aplicația completă',
  'The full app shows more on the map and has more settings. It is harder to use.': 'Aplicația completă arată mai multe pe hartă și are mai multe setări. E mai greu de folosit.',
  'Stay in simple mode': 'Rămân în modul simplu',
  'Open the full app': 'Deschide aplicația completă',
  'No stop with this name. Check the spelling, or type only part of it.': 'Nu găsesc o stație cu acest nume. Verifică ce ai scris sau scrie doar o parte din nume.',
  'See the buses on the map': 'Vezi autobuzele pe hartă',
  'Green dot: we see where the vehicle is now. No dot: the time comes from the timetable.':
    'Punct verde: vedem unde e vehiculul acum. Fără punct: ora e din orar.',
  'The buses coming to this stop, with their line number. They move on their own.':
    'Autobuzele care vin în stație, cu numărul liniei. Se mișcă singure pe hartă.',
  'No bus coming to this stop has a live position right now.':
    'Acum nu vedem pe hartă niciun autobuz care vine în stație.',
  'Tap a stop to see when the buses come.': 'Atinge o stație ca să vezi când vin autobuzele.',
  'Show where I am': 'Arată unde sunt',
  'I can’t load the stops. Check that the phone has internet.': 'Nu pot încărca stațiile. Verifică dacă telefonul are internet.',
  'I can’t load the times. Check that the phone has internet. I’ll try again on my own.': 'Nu pot încărca orele. Verifică dacă telefonul are internet. Încerc din nou singur.',
  // --- Settings rework (pages/SettingsPage)
  'Bugs and ideas': 'Probleme și idei',
  'With a stop open': 'Cu o stație deschisă',
  'For developers': 'Pentru dezvoltatori',
  'Auto': 'Automat',
  'Live: GPS positions only. Schedule: the timetable only. Both: live first, then the timetable.': 'În timp real: doar pozițiile GPS. Orar: doar programul. Ambele: întâi pozițiile GPS, apoi programul.',
  'Upcoming arrivals under each line at a stop, live ones first.': 'Sosirile următoare sub fiecare linie dintr-o stație, întâi cele în timp real.',
  'How far ahead arrivals show, night lines included.': 'Cât de departe în timp arată sosirile, inclusiv la liniile de noapte.',
  'Where there is room, vehicle cards list every detail, unknown ones too (AC, passengers, plate). Off, they list only what is known.': 'Unde e loc, cardurile vehiculelor arată toate detaliile, chiar și pe cele necunoscute (AC, călători, număr de înmatriculare). Dacă e oprit, arată doar ce se știe.',
  'How long STB’s warnings stay on a line in the arrivals once solved or posted. 0 hides them there; the Alerts tab still lists them all.': 'Cât timp rămân avertizările STB pe o linie, la sosiri, după ce problema e rezolvată sau după ce apare anunțul. Cu 0, nu mai apar acolo. Fila Anunțuri le arată în continuare pe toate.',
  'AMOLED is the dark theme on true black, which saves power on OLED screens.': 'AMOLED e tema întunecată pe negru complet. Pe ecranele OLED consumă mai puțină baterie.',
  'Auto follows your phone or browser: Romanian if it’s set to Romanian, English otherwise.': 'Automat folosește limba telefonului sau a browserului: română, dacă e setat pe română, altfel engleză.',
  'The green circles fly apart and together as you zoom. Off zooms more smoothly on slower phones.': 'Cercurile verzi se despart și se adună când faci zoom. Dacă e oprit, zoomul merge mai fluid pe telefoanele mai lente.',
  'Hours of weather on the map, starting with the current one. 0 hides it.': 'Câte ore de vreme arată harta, începând cu ora de acum. Cu 0, vremea nu apare.',
  'The map shows the vehicles coming to the stop and the routes they take, and follows them.': 'Harta arată vehiculele care vin spre stație și traseele lor și le urmărește.',
  'How many of each line’s vehicles the map shows, up to Vehicles per line in Arrivals. 0 shows none.': 'Câte vehicule arată harta pentru fiecare linie, cel mult cât ai setat la Vehicule pe linie, în Sosiri. Cu 0, nu arată niciunul.',
  'A badge on the map saying whether routes, stops and vehicles came from info.stb or GTFS.': 'O etichetă pe hartă care arată dacă traseele, stațiile și vehiculele vin de la info.stb sau din GTFS.',
  // --- Changelog (components/WhatsNew Changelog, Settings > About)
  'Changelog': 'Istoric versiuni',
  'Every change since the first version': 'Toate schimbările de la prima versiune',
  'Every change to OpenTB since the first version, newest first.': 'Toate schimbările din OpenTB de la prima versiune, întâi cele mai noi.',
  'Before version {v}': 'Înainte de versiunea {v}',
  'Since {date}': 'Din {date}',
  'A Changelog in Settings lists every change since the first version.': 'Istoricul versiunilor din Setări arată toate schimbările de la prima versiune.',
  "Weekly fleet and AC files: plain letters only (no diacritics), other companies' buses (STV, STCM, Regio Serv) listed with their operator, and a copy of every week in a public GitHub repository, OpenTB-db.": 'Fișierele săptămânale cu parcul și rapoartele de AC: doar litere simple (fără diacritice), autobuzele altor operatori (STV, STCM, Regio Serv) apar cu operatorul lor. Fiecare săptămână e copiată într-un depozit public pe GitHub, OpenTB-db.',
  'The first time OpenTB opens, the device name box is empty, with nothing suggested or filled in: type a name, then save.': 'Prima dată când deschizi OpenTB, câmpul pentru numele dispozitivului e gol, fără nicio sugestie. Scrie un nume, apoi salvează.',
  'Several stops open: their cards sit together at the top, each with its own colour and letter, also worn by the band over its arrivals and by its tag on the map.': 'Când ai mai multe stații deschise, cardurile lor stau împreună, sus. Fiecare stație are culoarea și litera ei. Le vezi și deasupra sosirilor ei și lângă ea, pe hartă.',
  'A saved group of stops shows on the map as one star with its number of stops. Closer in, its stops show as usual.': 'Un grup de stații salvat apare pe hartă ca o singură stea, cu numărul de stații. Când mărești harta, stațiile apar ca de obicei.',
  'A Timetable button on every stop: today’s times of all its lines, or of one line at a time.': 'Fiecare stație are un buton Program: orele de azi pentru toate liniile ei sau doar pentru una.',
  'Metro lines wear the colours of Metrorex’s own map, everywhere in the app.': 'Liniile de metrou au culorile de pe harta Metrorex, în toată aplicația.',
  'Buses, trams and trolleybuses whose model isn’t known are drawn with STB’s own pictures instead of OpenTB’s red and beige ones.': 'Autobuzele, tramvaiele și troleibuzele cu model necunoscut apar cu desenele făcute de STB, nu cu cele roșu cu bej făcute pentru OpenTB.',
  'On a line page, All draws the first direction in green and the second in light blue.': 'Pe pagina unei linii, Toate desenează primul sens cu verde și al doilea cu albastru deschis.',
  'The map no longer turns grey at its closest zoom. A stop’s vehicle-type buttons are smaller when the map is zoomed out, and each comes out of its own coloured part of the stop (left to right at metro stations).': 'Harta nu mai devine gri la zoomul maxim. Butoanele cu tipuri de vehicule ale unei stații sunt mai mici când micșorezi harta. Fiecare iese din partea colorată a stației (de la stânga la dreapta, la metrou).',
  'Near the start of a line, the next scheduled time tells you when a bus, tram or trolleybus is already waiting at the terminus. It turns live as soon as it leaves.': 'Aproape de capătul unei linii, următoarea oră programată îți arată când un autobuz, tramvai sau troleibuz așteaptă deja la capăt. Când pleacă, apare în timp real.',
  'Every panel with a pull tab works the same way: drag it up for full screen, down to fold it, tap the tab to open it again. On the Lines tab, tapping the map folds the panel instead of closing it.': 'Toate panourile cu mâner funcționează la fel: glisează în sus pentru ecran complet, în jos ca să le minimizezi și atinge mânerul ca să le deschizi din nou. În fila Linii, o atingere pe hartă minimizează panoul, nu îl închide.',
  'With several stops open, the map zooms to show all of them and their vehicles, and back in when you close some.': 'Când ai deschis mai multe stații, harta se micșorează ca să le arate pe toate, cu vehiculele lor. Când închizi câteva, se mărește la loc.',
  'The guide has new pictures and tips (favourites, times past midnight, the SMS ticket timer, full-screen arrivals), and the Romanian texts are simpler.': 'Ghidul are imagini și sfaturi noi: favorite, ore după miezul nopții, cronometrul biletului prin SMS, sosiri pe tot ecranul. Textele în română sunt mai simple.',
  'Servers keep the live positions of the lines people opened for 24 hours, then delete them, so reports like “the bus came early” can be checked.': 'Serverele păstrează 24 de ore pozițiile în timp real ale liniilor deschise de utilizatori, apoi le șterg. Așa putem verifica sesizări de tipul „autobuzul a venit mai devreme”.',
  'The Android app downloads now live in their own repository, OpenTB-APK.': 'Fișierele de instalare ale aplicației Android sunt acum într-un depozit separat, OpenTB-APK.',
  'Servers check the two live sources less often and wait while someone is using the app, so your live times always come first.': 'Serverele verifică mai rar cele două surse în timp real. Cât timp cineva folosește aplicația, verificarea așteaptă, ca orele tale în timp real să vină primele.',
  'Servers keep watch of both live sources (info.stb and mo-bi) and note each time one goes quiet and whether the other kept showing vehicles, to learn if mo-bi can stand in when info.stb is down.': 'Serverele urmăresc ambele surse în timp real, info.stb și mo-bi. Notează de fiecare dată când una nu mai răspunde și dacă cealaltă a arătat în continuare vehiculele. Așa aflăm dacă mo-bi poate ține locul lui info.stb când acesta nu merge.',
  'Servers update themselves: every night they get the newest OpenTB from GitHub and restart on it, with nothing to build.': 'Serverele se actualizează singure: în fiecare noapte iau cea mai nouă versiune OpenTB de pe GitHub și repornesc cu ea. Nu mai trebuie compilat nimic.',
  'After a power cut, the server checks OpenTB can reach STB and restarts it by itself if not, so live times come back on their own.': 'După o pană de curent, serverul verifică dacă OpenTB ajunge la STB. Dacă nu, îl repornește singur, iar sosirile în timp real revin de la sine.',
  'In the app: the home-screen icon is no longer cut off at the edges.': 'În aplicație: pictograma de pe ecranul principal nu mai e tăiată la margini.',
  'Settings are tidier: map options all in Map, your device’s name in This device, feedback on its own page, one Language choice (Auto, English or Română), and bigger text and switches.': 'Setări mai ordonate: toate opțiunile hărții sunt în Hartă, numele dispozitivului în Acest dispozitiv, iar sugestiile au pagina lor. Limba se alege într-un singur loc (Automat, English sau Română), iar textul și comutatoarele sunt mai mari.',
  'Several stops at once: open the other stops in the same place, or add any stop from the map, up to four, each with its own arrivals. The star saves them as one favourite.': 'Mai multe stații deodată: deschizi și celelalte stații din același loc sau adaugi orice stație de pe hartă, până la patru. Fiecare are sosirile ei. Steaua le salvează pe toate ca un singur favorit.',
  'The locate button finds you as soon as OpenTB opens, never disappears, and says why when it can’t find you.': 'Butonul de localizare te găsește imediat ce deschizi OpenTB și nu mai dispare. Când nu te poate găsi, spune de ce.',
  'Bug reports and feedback can carry files, up to 10 MB per message.': 'Rapoartele de probleme și sugestiile pot avea fișiere atașate, până la 10 MB pe mesaj.',
  'The arrivals say when info.stb is down and timetables are shown instead.': 'Când info.stb nu funcționează, sosirile spun asta și arată programul.',
  'Every device has a name, asked when OpenTB first opens, and is known by its own id instead of its address.': 'Fiecare dispozitiv are un nume, pe care OpenTB îl cere la prima deschidere. Serverul recunoaște dispozitivul după un id propriu, nu după adresă.',
  'AC reports count per device: one vote per vehicle, at most 2 reports a day about one vehicle and 20 in all.': 'Rapoartele de AC se numără pe dispozitiv: un vot pe vehicul, iar pe zi cel mult 2 rapoarte despre același vehicul și 20 în total.',
  'Metro trains are drawn in their line’s colours in the arrivals.': 'La sosiri, trenurile de metrou apar în culorile liniei lor.',
  'A bug report and feedback box at the end of Settings, and an admin page for the server’s owner.': 'La finalul Setărilor, o casetă pentru probleme și sugestii. Pentru proprietarul serverului, o pagină de administrare.',
  'The map loads its tiles and stops while you drag it; the locate button moved to the bottom right, tickets to the bottom left.': 'Harta încarcă imaginile și stațiile în timp ce o tragi. Butonul de localizare s-a mutat în dreapta jos, iar biletele în stânga jos.',
  'M5 is one line: one tile, one line page with all its branches, and one list at each station.': 'M5 e o singură linie: o casetă, o pagină cu toate ramurile și o singură listă în fiecare stație.',
  'Both AC counters open the reports they count.': 'Ambele contoare de AC deschid raportările pe care le numără.',
  'Line pages show where you are, with a locate button.': 'Paginile liniilor arată unde ești, cu un buton de localizare.',
  'Back closes an open panel before leaving the page or the app, and settings and favourites stick even right after a change.': 'Înapoi închide întâi panoul deschis, apoi pagina sau aplicația. Setările și favoritele rămân salvate chiar și imediat după o schimbare.',
  'Easier to read: hints, buttons and line badges have enough contrast in every theme, and green buttons no longer turn salmon when pressed.': 'Mai ușor de citit: indicațiile, butoanele și insignele liniilor au contrast suficient în toate temele. Butoanele verzi nu mai devin somon când le apeși.',
  'In the app: home-network addresses typed without a dot connect, and setup errors show in red.': 'În aplicație: adresele din rețeaua de acasă scrise fără punct se conectează, iar erorile de configurare apar cu roșu.',
  'Faster map zooming, double tap to zoom anywhere, and one-finger zoom like in Google Maps.': 'Zoom mai rapid pe hartă, dublă atingere pentru zoom oriunde și zoom cu un deget, ca în Google Maps.',
  'New Settings: a search at the top and one page per category.': 'Setări noi: o căutare sus și câte o pagină pentru fiecare categorie.',
  'In the app: the weather opens in the browser when the phone has no weather app.': 'În aplicație: vremea se deschide în browser când telefonul nu are o aplicație de vreme.',
  'In the app: when OpenTB can’t be reached, it says why (no connection, not at home, server off) and what to do.': 'În aplicație: când nu se poate conecta la OpenTB, spune de ce (fără conexiune, nu ești acasă, serverul e oprit) și ce poți face.',
  'In the app: a loading screen instead of a black one while OpenTB connects, and a quicker “can’t reach the server” screen.': 'În aplicație: cât timp OpenTB se conectează, apare un ecran de încărcare în loc de unul negru. Ecranul „serverul nu răspunde” apare mai repede.',
  'Notifications for favourite stops and followed lines, even with OpenTB closed, and a bell on every line to follow it.': 'Notificări pentru stațiile favorite și liniile urmărite, chiar și cu OpenTB închis. Fiecare linie are un clopoțel, ca s-o urmărești.',
  'AC reports are votes that fade over two weeks, can be shared between OpenTB servers, and need a device name.': 'Rapoartele de AC devin voturi care contează tot mai puțin, timp de două săptămâni. Se pot împărți între serverele OpenTB și cer un nume de dispozitiv.',
  'Line numbers on the vehicles and routes on the map, each line in its own shade, and “At the stop” on vehicle cards.': 'Pe hartă, vehiculele și traseele au numărul liniei, fiecare linie în nuanța ei. Cardurile vehiculelor arată „În stație”.',
  'The Android app: OpenTB as an app, with notifications, updates from inside the app and the logo you pick as its icon.': 'Aplicația Android: OpenTB ca aplicație, cu notificări, actualizări din aplicație și pictograma aleasă de tine.',
  'A live map of every stop, with the arrivals at any stop, the vehicles on their way and their routes drawn.': 'O hartă live cu toate stațiile, sosirile în orice stație, vehiculele care vin și traseele lor desenate.',
  'Stop search, favourite stops, ticket buying through STB’s channels and a guide to buying on board.': 'Căutarea stațiilor, stații favorite, cumpărarea biletelor prin canalele STB și un ghid pentru cumpărarea la bord.',
  'OpenTB’s own estimates for vehicles info.stb gives no time for, and warnings on lines with incidents.': 'Estimări proprii OpenTB pentru vehiculele cărora info.stb nu le dă timp și avertizări pe liniile cu incidente.',
  'The weather on the map, metro stations in their lines’ colours, and stop groups that stay fast when zooming.': 'Vremea pe hartă, stațiile de metrou în culorile liniilor lor și grupuri de stații care nu încetinesc zoomul.',
  'Romanian and English, dark, light and AMOLED themes, and the faulty-AC list.': 'Română și engleză, temele întunecată, luminoasă și AMOLED, și lista vehiculelor cu AC defect.',
  // --- Line timetable (components/LineTimetable)
  'Timetable': 'Program',
  'Line {name} timetable': 'Programul liniei {name}',
  'Stop': 'Stația',
  'Next departure': 'Următoarea plecare',
  // --- Stop timetable (components/StopTimetable) and several stops open
  'Timetable of {name}': 'Programul stației {name}',
  '{name} timetable': 'Programul stației {name}',
  'All lines': 'Toate liniile',
  'Next departures': 'Următoarele plecări',
  'Some lines’ timetables couldn’t load': 'Programul unor linii nu s-a încărcat',
  'Towards {places}': 'Spre {places}',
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
  'from an earlier day: info.stb isn’t answering': 'dintr-o zi trecută: info.stb nu răspunde',
  // --- What's new (components/WhatsNew)
  'Updated': 'Actualizat',
  'What’s new in OpenTB': 'Ce e nou în OpenTB',
  'Here’s what got better since your last visit.': 'Iată ce s-a îmbunătățit de la ultima vizită.',
  'Great, got it': 'Super, am înțeles',
  'SMS tickets get a timer: after you buy one, the map’s ticket button counts down how long it’s still valid.':
    'Biletele prin SMS au cronometru: după ce cumperi unul, butonul de bilete de pe hartă arată cât timp mai e valabil.',
  'In the app: OpenTB can send the ticket SMS itself, after asking you, so it knows it was sent. It never reads your messages.':
    'În aplicație: OpenTB poate trimite singur SMS-ul pentru bilet, după ce te întreabă. Așa știe că SMS-ul a plecat. Nu îți citește niciodată mesajele.',
  'Your location catches up straight away when you come back to OpenTB from another app.':
    'Locația ta se actualizează imediat când revii în OpenTB din altă aplicație.',
  'The weather on the map opens your phone’s weather app on iPhones and on Samsung, Xiaomi and Huawei phones, and on any phone in the app.':
    'Vremea de pe hartă deschide aplicația de vreme a telefonului: pe iPhone și pe telefoanele Samsung, Xiaomi și Huawei, iar în aplicația OpenTB pe orice telefon.',
  'Updates now install by themselves in the background: no more closing and reopening OpenTB to get them.':
    'Actualizările se instalează acum singure, în fundal. Nu mai trebuie să închizi și să redeschizi OpenTB.',
  'Fixed: opening a tab right after an update could leave a black screen until OpenTB was closed.':
    'Reparat: dacă deschideai o filă imediat după o actualizare, ecranul putea rămâne negru până închideai OpenTB.',
  'Your favourite stops show on the map as gold stars, even zoomed out, so they’re easy to find.':
    'Stațiile tale favorite apar pe hartă ca stele aurii, chiar și cu harta micșorată, ca să le găsești ușor.',
  'On computers, metro arrivals show the train in its line’s colours, as on phones.':
    'Pe calculator, sosirile de metrou arată trenul în culorile liniei, ca pe telefon.',
  'Fixed: with several stops open, closing or adding one, or changing the vehicle filter, could close the others.':
    'Reparat: cu mai multe stații deschise, dacă închideai sau adăugai una ori schimbai filtrul de vehicule, celelalte se puteau închide.',
  'Fixed: after an update in the background, the stops you had open stay open, and the What’s new card no longer closes by itself.':
    'Reparat: după o actualizare în fundal, stațiile deschise rămân deschise, iar cardul „Ce e nou” nu se mai închide singur.',
  'Fixed: the back button closes only the panel on top, such as a line’s timetable over its stop.':
    'Reparat: butonul Înapoi închide doar panoul de deasupra, de exemplu programul unei linii peste stația ei.',
  'Fixed: when STB stops sending live positions, a line’s page says so and shows where its vehicles were last, instead of “0 vehicles”.':
    'Reparat: când STB nu mai trimite pozițiile în timp real, pagina liniei spune asta. În loc de „0 vehicule”, arată unde au fost vehiculele ultima dată.',
  'Fixed: the browser’s translation no longer mangles OpenTB (such as “21 de ani” for tram 21). OpenTB has its own Romanian and English in Settings.':
    'Reparat: traducerea browserului nu mai strică OpenTB (de exemplu „21 de ani” în loc de tramvaiul 21). OpenTB are propria traducere în română și engleză, în Setări.',
  'Fixed: on iPhones, OpenTB asks for your location once when you open it, not again on every page and every half minute.':
    'Reparat: pe iPhone, OpenTB îți cere locația o singură dată când îl deschizi, nu la fiecare pagină și la fiecare jumătate de minut.',
  'Fixed: when STB’s alerts feed has been empty for hours, the Alerts tab says STB isn’t sending alerts, instead of “all running normally”.':
    'Reparat: când fluxul de anunțuri STB e gol de ore întregi, fila Anunțuri spune că STB nu trimite anunțuri, în loc de „totul funcționează normal”.',
  'Fixed: on phones, Settings no longer squeeze a setting’s text into a narrow column next to a wide control such as the theme picker: the control goes under the text.':
    'Reparat: pe telefon, Setările nu mai înghesuie textul unei setări lângă un buton lat, cum e alegerea temei. Butonul trece acum sub text.',
  'App logo: in the Android app, a Restart OpenTB button switches the home-screen icon right away. On the website, Settings explain how your phone changes the home-screen icon.':
    'Logo-ul aplicației: în aplicația Android, butonul Repornește OpenTB schimbă imediat pictograma de pe ecranul principal. Pe site, Setările explică cum schimbă telefonul pictograma.',
  'Just added': 'Adăugat acum',
  'For administrators': 'Pentru administratori',
  'A vehicle you tap on the map keeps its size, marked by its gold frame, so a long tram no longer covers the streets and stops around it.':
    'Un vehicul pe care îl atingi pe hartă își păstrează mărimea și are un chenar auriu. Astfel, un tramvai lung nu mai acoperă străzile și stațiile din jur.',
  'Your location shows faster when you open OpenTB and stays ready when you switch tabs or lines. A rough first position shows as a circle until the GPS finds you exactly.':
    'Locația ta apare mai repede când deschizi OpenTB și rămâne gata când treci de la o filă sau o linie la alta. O primă poziție aproximativă apare ca un cerc, până când GPS-ul te găsește exact.',
  'With battery saver on, the GPS stops as soon as you leave the map or a line, to save battery. In the Android app this follows the phone’s battery saver; in a browser, a battery under 20% that isn’t charging counts as battery saver.':
    'Cu economisirea bateriei pornită, GPS-ul se oprește imediat ce ieși de pe hartă sau de pe o linie. În aplicația Android, asta urmează setarea telefonului. În browser, o baterie sub 20% care nu se încarcă contează ca economisire.',
  'Fixed: on a line page, the location button did nothing after you had moved the map.':
    'Reparat: pe pagina unei linii, butonul de locație nu făcea nimic după ce mutai harta.',
  'Fixed: a vehicle that had just turned round at the end of its line could drop off a stop’s arrivals for a few minutes.':
    'Reparat: un vehicul care tocmai se întorsese la capătul liniei putea dispărea câteva minute din sosirile unei stații.',
  'On the map, the dashed path of a vehicle that first finishes its trip the other way has a slightly different colour from the line’s solid path.':
    'Pe hartă, traseul punctat al unui vehicul care termină întâi cursa în sens invers are o culoare puțin diferită de traseul plin al liniei.',
  'When STB stops sending a line’s live positions, the line page shows its vehicles from mo-bi.ro instead, and says so.':
    'Când STB nu mai trimite pozițiile în timp real ale unei linii, pagina liniei arată vehiculele de la mo-bi.ro și spune asta.',
  'Alerts stay on screen when STB’s alerts feed stops answering for a while.':
    'Anunțurile rămân pe ecran când fluxul de anunțuri STB nu răspunde o vreme.',
  'Tapping a notification opens the stop or line it is about. A repeated notification makes a sound again.':
    'Când atingi o notificare, se deschide stația sau linia despre care este. O notificare repetată sună din nou.',
  'Times are correct on the days the clocks change.':
    'Orele sunt corecte și în zilele în care se schimbă ora.',
  'Heating reports are now published every week next to the AC reports, in OpenTB’s public data.':
    'Rapoartele de încălzire se publică acum în fiecare săptămână, lângă cele de AC, în datele publice OpenTB.',
  'Fixed 60 bugs, including one that could close OpenTB, added to the home screen, right after it opened.':
    'Am reparat 60 de erori, printre care una care putea închide OpenTB, adăugat pe ecranul principal, imediat după deschidere.',
  'Simple mode has a map. It opens on the streets around you: tap a stop to see when the buses come. On a stop, “See the buses on the map” shows where the next buses are now.':
    'Modul simplu are o hartă. Se deschide pe străzile din jurul tău: atinge o stație ca să vezi când vin autobuzele. Într-o stație, „Vezi autobuzele pe hartă” arată unde sunt acum următoarele autobuze.',
  'Simple mode: a green dot next to a time means we see where the vehicle is now. No dot means the time comes from the timetable. A note under the times explains this.':
    'Modul simplu: un punct verde lângă oră înseamnă că vedem unde e vehiculul acum. Fără punct, ora e din orar. O notă sub timpi explică asta.',
  'The same answer sent twice about the same vehicle on the same day now counts once. To change your answer, send the other one.':
    'Același răspuns trimis de două ori despre același vehicul în aceeași zi se numără acum o singură dată. Ca să-ți schimbi răspunsul, trimite-l pe celălalt.',
  'Other OpenTB servers that already count for AC reports now count for heating reports too, without a new 48-hour wait.':
    'Serverele OpenTB care contează deja la rapoartele de AC contează acum și la cele de încălzire, fără o nouă așteptare de 48 de ore.',
  'The vehicle card shows clear messages instead of error codes when a report can’t be sent.':
    'Fișa vehiculului arată mesaje clare, nu coduri de eroare, când un raport nu poate fi trimis.',
  'Fixed: at the first stops of a line, vehicles still coming back from the other end showed as arriving in 0 to 2 minutes, even when they were kilometres away. They now show when they can really arrive.': 'Reparat: la primele stații ale unei linii, vehiculele care încă veneau dinspre celălalt capăt apăreau că sosesc în 0–2 minute, chiar dacă erau la câțiva kilometri. Acum apar cu ora la care pot ajunge de fapt.',
  'The times OpenTB works out itself, for vehicles STB gives no time for, now use the running times from STB’s own timetable data, so they are closer to when the vehicle really comes.': 'Timpii calculați de OpenTB, pentru vehiculele fără timp de la STB, folosesc acum duratele de mers din datele oficiale de orar ale STB, așa că sunt mai aproape de sosirea reală.',
  'The bus, tram and trolleybus filters at a stop now slide into place smoothly, without the small wobble at the end.': 'Filtrele pentru autobuz, tramvai și troleibuz de la o stație se așază acum lin, fără tremuratul de la final.',
  'Fixed: in simple mode, the map sometimes drew a straight line across the road, from a bus’s path to the stop on the other side. Each bus’s path now ends at the stop it really comes to.': 'Reparat: în modul simplu, harta trăgea uneori o linie dreaptă peste drum, de la traseul unui autobuz până la stația de pe partea cealaltă. Traseul fiecărui autobuz se termină acum la stația la care vine.',
  'One passkey is enough. On a computer, sign in with the passkey on your phone: choose the phone in the window that opens, then confirm on the phone.':
    'O singură cheie de acces ajunge. Pe calculator, conectează-te cu cheia de acces de pe telefon. Alege telefonul în fereastra care se deschide, apoi confirmă pe telefon.',
  'OpenTB now accepts admin changes only from its own page, port included, so other apps at the same server address cannot pose as it. If you run your own server, pass the port on to OpenTB (nginx: proxy_set_header Host $http_host;).':
    'OpenTB acceptă schimbări de administrare doar de pe propria pagină, cu tot cu port. Astfel, alte aplicații de la aceeași adresă de server nu se pot da drept OpenTB. Dacă ai propriul server, transmite portul către OpenTB (nginx: proxy_set_header Host $http_host;).',
  'Fixed: from about 1 pm until late evening, stops showed only the vehicles tracked live, without the times from the timetable. STB’s site now sends only part of each day’s timetable, so OpenTB fills in the missing hours from STB’s own timetable data.':
    'Reparat: cam de la ora 13 până seara târziu, stațiile arătau doar vehiculele urmărite în timp real, fără orele din program. Site-ul STB trimite acum doar o parte din programul zilei. OpenTB completează orele lipsă din datele de orar publicate de STB.',
  'Fixed: in Firefox, the list of AC or heating reports could open too high, with its title cut off and the tab bar showing below it.':
    'Reparat: în Firefox, lista rapoartelor despre aer condiționat sau încălzire se putea deschide prea sus. Titlul listei era tăiat, iar sub listă se vedea bara de jos.',
  'Admins now sign in with a passkey: your fingerprint, face or phone screen lock. There is no password. Passkeys work at the server’s https address.': 'Administratorii se conectează acum cu o cheie de acces: amprenta, fața sau blocarea ecranului telefonului. Nu există parolă. Cheile de acces merg la adresa https a serverului.',
  'A device without your passkey can still sign in. It shows a number, and you pick that number in Settings → Admins on a device where you are signed in.': 'Un dispozitiv fără cheia ta de acces se poate conecta și așa. Afișează un număr, iar tu alegi același număr în Setări → Administratori, pe un dispozitiv unde ești conectat.',
  'Being on the server’s home network no longer makes a device an admin. Devices that were admins before stay signed in for 14 days, so add a passkey before then. If you lose access, the README explains how to get a one-time owner code at the server.': 'Dacă ești în rețeaua de acasă a serverului, nu mai devii automat administrator. Dispozitivele care erau administratori rămân conectate 14 zile, așa că adaugă o cheie de acces până atunci. Dacă pierzi accesul, README-ul explică cum obții la server un cod unic de proprietar.',
  'The owner adds a new admin with an invite link that works once, for one day. Approving a device, adding or removing an admin, and removing a passkey ask for your fingerprint again.': 'Proprietarul adaugă un administrator nou cu un link de invitație care merge o singură dată, timp de o zi. Aprobarea unui dispozitiv, adăugarea sau ștergerea unui administrator și ștergerea unei chei de acces îți cer din nou amprenta.',
  'For people who run their own OpenTB server: the Kubernetes setup is now a Helm chart that reads the same .env file as Docker. The README explains how to install and update it.': 'Pentru cei care au propriul server OpenTB: instalarea pe Kubernetes este acum un chart Helm care citește același fișier .env ca Docker. Fișierul README arată cum îl instalezi și cum îl actualizezi.',
  'The wheelchair sign now shows for each vehicle that has a low floor or a ramp, not for every vehicle of a line. It also shows when the vehicle positions come from the backup source.': 'Semnul pentru scaun rulant apare acum la fiecare vehicul cu podea joasă sau rampă, nu la toate vehiculele unei linii. Apare și când pozițiile vehiculelor vin din sursa de rezervă.',
  'Fixed: line disruption marks, the alerts on a line’s page and disruption notifications work again. STB’s alerts no longer list the lines they affect, so OpenTB now reads the lines from the alert text.': 'Reparat: marcajele de perturbare de pe linii, anunțurile de pe pagina unei linii și notificările despre perturbări funcționează din nou. Anunțurile STB nu mai indică liniile afectate, așa că OpenTB le citește acum din textul anunțului.',
  'A disruption STB has said nothing more about for 36 hours no longer shows on its lines. The alert itself stays in Alerts.': 'O perturbare despre care STB nu a mai anunțat nimic de 36 de ore nu mai apare pe liniile ei. Anunțul rămâne în pagina Anunțuri.',
  'The STB fleet list in the public data repository is now written once a week, as it stood at the end of the week, like the other weekly files. Files already published stay as they are.': 'Lista parcului STB din depozitul public de date se scrie acum o dată pe săptămână, așa cum era la sfârșitul săptămânii, ca celelalte fișiere săptămânale. Fișierele deja publicate rămân cum sunt.',
  'The info.stb limits page loads much faster and shows when a change is still loading.':
    'Pagina Limitele info.stb se încarcă mult mai repede și arată când o schimbare încă se încarcă.',
  'When it is cold outside, the AC tab becomes the Heating tab. Report whether a vehicle’s heating works, the same way as the AC. Heating and AC reports are kept apart.':
    'Când e frig afară, fila AC devine fila Încălzire. Spune dacă merge încălzirea într-un vehicul, la fel ca la AC. Rapoartele de încălzire și cele de AC sunt separate.',
  'You can now add the registration plate of any vehicle, not only one coming to your stop. Search by vehicle number, line, type or model: the other fields fill themselves in when only one answer fits. Open it from a vehicle card with no plate (“Add it”) or from the Heating tab.':
    'Acum poți adăuga numărul de înmatriculare al oricărui vehicul, nu doar al celui care vine în stație. Caută după numărul vehiculului, linie, tip sau model: celelalte câmpuri se completează singure când se potrivește un singur răspuns. Deschide pagina din fișa unui vehicul fără număr („Adaugă-l”) sau din fila Încălzire.',
  'A new plate shows for everyone once two people in different places send it.':
    'Un număr nou apare pentru toți după ce îl trimit două persoane din locuri diferite.',
  'Arrival times now show one minute less, so a vehicle about a minute away shows 0 min. “Now” still means it is at the stop.':
    'Timpii de sosire arată acum cu un minut mai puțin, așa că un vehicul aflat la aproximativ un minut distanță arată 0 min. „Acum” înseamnă în continuare că vehiculul e în stație.',
  'Fixed 18 vulnerabilities, added 12 improvements and 3 bug fixes.':
    'Am reparat 18 vulnerabilități și am adăugat 12 îmbunătățiri și 3 remedieri de erori.',
  'OpenTB now asks before it replaces an admin key already on this device.':
    'OpenTB întreabă acum înainte să înlocuiască o cheie de administrator existentă pe acest dispozitiv.',
  'The vehicle card now shows the vehicle’s registration plate, when it is known.':
    'Fișa vehiculului afișează acum numărul de înmatriculare, atunci când este cunoscut.',
  'Vehicles that will reach your stop after turning around at the end of the line are now marked on the map with a dashed line. The dashes adjust to the zoom level, so the route stays easy to follow.':
    'Vehiculele care ajung în stația ta după ce întorc la capătul liniei sunt marcate pe hartă cu o linie întreruptă. Lungimea liniuțelor se potrivește cu nivelul de zoom, ca traseul să rămână ușor de urmărit.',
  'The map finds your location faster when OpenTB opens. If you have already opened a stop or moved the map, it no longer jumps to your location when it is found.':
    'Harta îți găsește locația mai repede când deschizi OpenTB. Dacă ai deschis deja o stație sau ai mutat harta, aceasta nu mai sare la locația ta când este găsită.',
  'Metro station icons now show the line colours in the same order as the station signs.':
    'Pictogramele stațiilor de metrou afișează culorile liniilor în aceeași ordine ca pe indicatoarele din stație.',
  'A new setting in Settings › Map lets you choose how far you need to zoom in before other stops reappear while a stop is open.':
    'O setare nouă, în Setări › Hartă, îți permite să alegi cât trebuie să mărești harta pentru ca celelalte stații să reapară când o stație este deschisă.',
  'Administrators can remove incorrect AC reports and pause reporting from a device for a set time or permanently.':
    'Administratorii pot șterge rapoartele AC greșite și pot opri raportările de pe un dispozitiv pentru o perioadă sau definitiv.',
  'Administrators have a new page in Settings that shows whether each data source is responding.':
    'Administratorii au o pagină nouă în Setări care arată dacă fiecare sursă de date răspunde.',
  'Administrators can see how many servers share AC reports right now, and can ask the server owner to turn sharing on.':
    'Administratorii văd câte servere împart acum rapoartele AC și pot cere proprietarului serverului să pornească partajarea.',
  'Admins: link codes last a month and stay listed in Settings → Admins, with the time left or who used each and on which device (APK or PWA); any code can be deleted.':
    'Administratori: codurile de legare durează o lună și rămân în Setări → Administratori. Fiecare cod arată cât timp mai are sau cine l-a folosit și pe ce dispozitiv (APK sau PWA). Orice cod se poate șterge.',
  'Admins sign in once on each of their devices and keep the admin pages anywhere, at home or on mobile data. The app and the phone’s browser link to each other by themselves, and every device says whether it uses the app (APK) or the browser (PWA).':
    'Administratorii se conectează o singură dată pe fiecare dispozitiv și au paginile de administrare oriunde, acasă sau pe date mobile. Aplicația și browserul telefonului se leagă singure. Fiecare dispozitiv arată dacă folosește aplicația (APK) sau browserul (PWA).',
  'What’s new lists everything you missed, version by version, when you skipped updates.':
    '„Ce e nou” arată tot ce ai ratat, versiune cu versiune, când ai sărit peste actualizări.',
  // --- Admins (components/AdminPeople)
  '1 day left': '1 zi rămasă',
  '{n} days left': '{n} zile rămase',
  'Cancelled a link code': 'A anulat un cod de legare',
  'Deleted a link code': 'A șters un cod de legare',
  'This device': 'Acest dispozitiv',
  'Admin as {name}': 'Admin ca {name}',
  'Owner': 'Proprietar',
  'Admins': 'Administratori',
  'That code doesn’t work: it was mistyped, already used or has expired.': 'Codul nu merge: e greșit, a fost deja folosit sau a expirat.',
  'Too many wrong tries. Try again in 15 minutes.': 'Prea multe încercări greșite. Încearcă din nou peste 15 minute.',
  'That passkey isn’t an admin’s on this server.': 'Cheia de acces nu aparține unui administrator al acestui server.',
  'The passkey didn’t work on this device. Try again, or ask another device to approve this one.': 'Cheia de acces nu a mers pe acest dispozitiv. Încearcă din nou sau cere aprobarea de pe alt dispozitiv.',
  'This device already has a passkey for you.': 'Acest dispozitiv are deja o cheie de acces pentru tine.',
  'Passkeys work only at the server’s https address.': 'Cheile de acces merg doar la adresa https a serverului.',
  'This needs your fingerprint on a device with a passkey.': 'Pentru asta ai nevoie de amprentă pe un dispozitiv cu cheie de acces.',
  'Wrong number: the request was refused. The device can ask again.': 'Număr greșit: cererea a fost refuzată. Dispozitivul poate cere din nou.',
  'Nobody runs this server yet: use the setup code from the server.': 'Serverul nu are încă un administrator: folosește codul de configurare de pe server.',
  'Too many requests waiting. Try again in two minutes.': 'Sunt prea multe cereri în așteptare. Încearcă din nou peste două minute.',
  'The owner keeps at least one passkey.': 'Proprietarul trebuie să păstreze cel puțin o cheie de acces.',
  'That is gone already.': 'Nu mai există.',
  'Signed in.': 'Te-ai conectat.',
  'The request was refused.': 'Cererea a fost refuzată.',
  'Nobody answered in time. Ask again.': 'Nu a răspuns nimeni la timp. Cere din nou.',
  'Sign in': 'Conectare',
  'Sign in with a passkey': 'Conectează-te cu o cheie de acces',
  'With your fingerprint, face or screen lock. No password. Passkey on your phone? Choose the phone in the window that opens.': 'Cu amprenta, fața sau blocarea ecranului. Fără parolă. Ai cheia de acces pe telefon? Alege telefonul în fereastra care se deschide.',
  'Ask another device to approve this one': 'Cere aprobarea de pe alt dispozitiv',
  'For a device without your passkey. On a device where you’re signed in, you pick the number shown here.': 'Pentru un dispozitiv fără cheia ta de acces. Pe un dispozitiv conectat, alegi numărul afișat aici.',
  'On a device where you’re signed in, open Settings → Admins and pick this number:': 'Pe un dispozitiv conectat, deschide Setări → Administratori și alege acest număr:',
  '{s} s left': 'încă {s} s',
  'You run this server now, as {name}. Add a passkey to sign in next time.': 'Acum administrezi acest server, ca {name}. Adaugă o cheie de acces ca să te conectezi data viitoare.',
  'Signed in as {name}. Add a passkey to sign in next time.': 'Te-ai conectat ca {name}. Adaugă o cheie de acces ca să te conectezi data viitoare.',
  'Set up this server': 'Configurează acest server',
  'Use a code': 'Folosește un cod',
  'Nobody runs this server yet. Its setup code is in the server’s log (docker compose logs backend). Whoever enters it becomes the owner.': 'Serverul nu are încă un administrator. Codul de configurare este în jurnalul serverului (docker compose logs backend). Cine îl introduce devine proprietar.',
  'An invite from the owner, or an owner code made at the server. Each works once.': 'O invitație de la proprietar sau un cod de proprietar făcut pe server. Fiecare merge o singură dată.',
  'Code': 'Cod',
  'Waiting for your answer': 'Așteaptă răspunsul tău',
  '{device} asks to sign in as you': '{device} cere să se conecteze ca tine',
  'Pick the number that device shows. Not yours? Refuse it.': 'Alege numărul afișat pe acel dispozitiv. Nu e al tău? Refuză cererea.',
  'Approved.': 'Aprobat.',
  'Refused.': 'Refuzat.',
  'Refuse': 'Refuză',
  'Signed in as {name}': 'Conectat ca {name}',
  'With the old admin key, until {date}. Add a passkey to stay signed in.': 'Cu vechea cheie de administrator, până pe {date}. Adaugă o cheie de acces ca să rămâi conectat.',
  'Signed out on {date} if not used before then.': 'Te deconectează pe {date} dacă nu îl folosești până atunci.',
  'Passkey added. Next time, sign in with it.': 'Cheie de acces adăugată. Data viitoare, conectează-te cu ea.',
  'Add a passkey': 'Adaugă o cheie de acces',
  'With the old admin key, until {date}. After that, sign in with your passkey.': 'Cu vechea cheie de administrator, până pe {date}. După aceea, conectează-te cu cheia de acces.',
  'You don’t need a passkey on every device. To sign in here, choose your phone in the passkey window and confirm on the phone.': 'Nu ai nevoie de o cheie de acces pe fiecare dispozitiv. Ca să te conectezi aici, alege telefonul în fereastra cheii de acces și confirmă pe telefon.',
  'Add one on this device anyway': 'Adaug-o totuși și pe acest dispozitiv',
  'Sign in with your fingerprint, face or screen lock. Your phone’s password manager keeps it on your other devices too.': 'Te conectezi cu amprenta, fața sau blocarea ecranului. Managerul de parole al telefonului o păstrează și pe celelalte dispozitive ale tale.',
  'You have no passkey yet. Open OpenTB at the server’s https address in a browser to add one; without it, only the server’s owner code lets you back in.': 'Nu ai încă o cheie de acces. Deschide OpenTB în browser, la adresa https a serverului, ca să adaugi una. Fără ea, intri din nou doar cu codul de proprietar de pe server.',
  'On this device only.': 'Doar pe acest dispozitiv.',
  'New invite': 'Invitație nouă',
  'An invite is open until {when}.': 'O invitație este valabilă până {when}.',
  'Not signed in anywhere yet.': 'Nu este încă conectat nicăieri.',
  'Passkey from {device}': 'Cheie de acces de pe {device}',
  'used {when}': 'folosită {when}',
  'Remove this passkey? The devices signed in with it are signed out.': 'Ștergi această cheie de acces? Dispozitivele conectate cu ea sunt deconectate.',
  'They get an invite link that works once, for a day. They open it, sign in and add their own passkey.': 'Primește un link de invitație care merge o singură dată, timp de o zi. Îl deschide, se conectează și își adaugă propria cheie de acces.',
  'For {name}. Works once, until {date}. Shown only now.': 'Pentru {name}. Merge o singură dată, până {date}. Apare doar acum.',
  'passkey': 'cheie de acces',
  'approved by another device': 'aprobat de pe alt dispozitiv',
  'one-time code': 'cod de unică folosință',
  'old admin key': 'vechea cheie de administrator',
  'Set up the server': 'A configurat serverul',
  'Used an owner code from the server': 'A folosit un cod de proprietar de pe server',
  'Signed in with a passkey': 'S-a conectat cu o cheie de acces',
  'Signed out': 'S-a deconectat',
  'Added a passkey': 'A adăugat o cheie de acces',
  'Removed a passkey': 'A șters o cheie de acces',
  'Approved a device': 'A aprobat un dispozitiv',
  'Refused a device': 'A refuzat un dispozitiv',
  'Refused a device (wrong number)': 'A refuzat un dispozitiv (număr greșit)',
  'Signed a device out': 'A deconectat un dispozitiv',
  'Made an invite': 'A făcut o invitație',
  'Used an invite': 'A folosit o invitație',
  'Moved from the old admin key': 'A trecut de la vechea cheie de administrator',
  'Nobody runs this server yet: set it up with the code from the server.': 'Serverul nu are încă un administrator: configurează-l cu codul de pe server.',
  'Run this server? Sign in here.': 'Administrezi acest server? Conectează-te aici.',
  'You': 'Tu',
  'Remove {name} as an admin, on every device?': 'Îl scoți pe {name} din administratori, de pe toate dispozitivele?',
  'last seen {when}': 'văzut ultima dată {when}',
  'Sign out': 'Deconectează',
  'Activity': 'Activitate',
  'Nothing yet.': 'Nimic încă.',
  'by {name}': 'de {name}',
  'Type a name: letters, digits, spaces, dots and dashes.': 'Scrie un nume: litere, cifre, spații, puncte și liniuțe.',
  'Only the owner can do that.': 'Doar proprietarul poate face asta.',
  'Couldn’t reach the server. Try again.': 'Serverul nu răspunde. Încearcă din nou.',
  'Your name': 'Numele tău',
  'Become the owner': 'Devino proprietar',
  'Add an admin': 'Adaugă un administrator',
  'Their name': 'Numele lui',
  'Add': 'Adaugă',
  'Link copied': 'Link copiat',
  'Copy the link': 'Copiază linkul',
  'Open': 'Deschide',
  'Claimed the server': 'A revendicat serverul',
  'Made a link code': 'A creat un cod de legare',
  'Linked a device': 'A legat un dispozitiv',
  'Removed a device': 'A scos un dispozitiv',
  'Added an admin': 'A adăugat un administrator',
  'Removed an admin': 'A scos un administrator',
  'Fixed: stopping the map mid-flight (with a finger or the locate button) no longer leaves the vehicles’ routes drawn in the wrong place, folding the arrivals zooms in on the stop and its vehicles when there’s room, and the locate button keeps the map on you.':
    'Reparat: dacă oprești harta în mijlocul unei mișcări (cu degetul sau cu butonul de localizare), traseele vehiculelor nu mai rămân desenate în locul greșit. Când strângi sosirile, harta se apropie de stație și de vehicule, dacă e loc. Butonul de localizare ține harta pe tine.',
  'In the app: updates download from your OpenTB server while you keep using the app, pick up again if the connection drops, and install with no questions on Android 12 and newer. This needs the new app installed by hand once.':
    'În aplicație: actualizările se descarcă de pe serverul tău OpenTB în timp ce folosești aplicația. Dacă se întrerupe conexiunea, descărcarea continuă. Pe Android 12 și mai nou, se instalează fără întrebări. Pentru asta, instalează o dată de mână noua aplicație.',
  'You missed {n} updates. Here’s everything, newest first.': 'Ai ratat {n:de} actualizări. Iată tot, întâi cele mai noi.',
  'Version {v}': 'Versiunea {v}',
  'The look-ahead window now reaches past midnight: late in the evening you see the first trips of the morning, with Saturday’s and Sunday’s timetables when the next day is one.':
    'Intervalul de căutare trece acum de miezul nopții: seara târziu vezi primele curse de dimineață. Dacă a doua zi e sâmbătă sau duminică, vezi programul acelei zile.',
  'On phones, drag the arrivals all the way up to fill the screen.':
    'Pe telefon, trage sosirile până sus ca să umple tot ecranul.',
  'The locate button sits in the same place on line pages as on the map.':
    'Butonul de localizare e în același loc pe paginile liniilor și pe hartă.',
  'A line’s Timetable opens at the stop nearest to you.':
    'Programul unei linii se deschide la stația cea mai apropiată de tine.',
  'In the app: the notification test says what to check when nothing shows up.':
    'În aplicație: testul de notificări îți spune ce să verifici când nu apare nimic.',
  'Bus, tram and trolleybus stops now come straight from info.stb, so stops that showed nothing, like Intrarea Diamantului (482), show their times.':
    'Stațiile de autobuz, tramvai și troleibuz vin acum direct de la info.stb. Așa, stații care nu arătau nimic, ca Intrarea Diamantului (482), își arată orele.',
  'Every line has a Timetable button: today’s departures at any stop, with the next one highlighted.':
    'Fiecare linie are un buton Program: plecările de azi din orice stație, cu următoarea evidențiată.',
  'The AC tab fills in the vehicle number from the line you were following in the Lines tab too.':
    'Fila AC completează numărul vehiculului și după linia pe care o urmăreai în fila Linii.',
  'With several stops open, the map shows the vehicles coming to each of them.':
    'Cu mai multe stații deschise, harta arată vehiculele care vin spre fiecare dintre ele.',
  'Your dot follows you as you move, and live vehicles come back by themselves after info.stb was down.':
    'Punctul tău te urmează când te miști. Vehiculele în timp real revin singure după ce info.stb n-a mers.',
  'In the app: Attach files opens your files, and the app offers to turn Location on.':
    'În aplicație: butonul Atașează fișiere îți deschide fișierele, iar aplicația se oferă să pornească Localizarea.',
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
  'No active service at this stop right now.': 'Acum nu circulă nicio cursă prin această stație.',
  'Timetable for now: live times are loading…': 'Deocamdată, orarul: sosirile în timp real se încarcă…',
  'Open line {name}': 'Deschide linia {name}',
  'Open line {name} ({dir})': 'Deschide linia {name} ({dir})',
  'Live': 'În timp real',
  'Scheduled': 'Programat',
  'A bus is waiting at the terminus': 'Un autobuz așteaptă la capătul liniei',
  'Waiting at the terminus': 'Așteaptă la capătul liniei',
  'A vehicle waiting at the end of its line now stays on the stop’s map, where it stands. One coming in to the end of its line gets an arrival time too.':
    'Un vehicul care așteaptă la capătul liniei rămâne acum pe harta stației, acolo unde stă. Un vehicul care vine spre capătul liniei are acum și el o oră de sosire.',
  'A tram is waiting at the terminus': 'Un tramvai așteaptă la capătul liniei',
  'A trolleybus is waiting at the terminus': 'Un troleibuz așteaptă la capătul liniei',
  'Metro train': 'Tren de metrou',
  // --- Device names, AC caps, info.stb limits (0.2.11)
  'MANDATORY FOR TESTING PURPOSES': 'OBLIGATORIU PENTRU TESTARE',
  'Name this device': 'Dă un nume acestui dispozitiv',
  'Type a name for this device, then save.': 'Scrie un nume pentru acest dispozitiv, apoi salvează.',
  'Admin': 'Administrator',
  'This device is on the server’s own network, so it sees the admin pages.': 'Acest dispozitiv este în rețeaua serverului, așa că vede paginile de administrare.',
  'Bug reports and feedback': 'Probleme și sugestii primite',
  'Report a bug or send feedback': 'Raportează o problemă sau trimite o sugestie',
  'What went wrong, or what would you like? Say what you tapped and what you expected.': 'Ce n-a mers sau ce ți-ai dori? Spune ce ai atins și ce așteptai să se întâmple.',
  'Goes to whoever runs this server, with this device’s name.': 'Mesajul ajunge la cine administrează serverul, cu numele acestui dispozitiv.',
  'Send': 'Trimite',
  'Sent. Thank you!': 'Trimis. Mulțumim!',
  'That’s 20 messages today, the most for one day. Try again tomorrow.': 'Ai trimis azi 20 de mesaje, cele mai multe pentru o zi. Încearcă din nou mâine.',
  'Couldn’t send. Try again.': 'Nu s-a putut trimite. Încearcă din nou.',
  'Nothing sent yet.': 'Nimic trimis încă.',
  'Only for devices on the server’s own network.': 'Doar pentru dispozitivele din rețeaua serverului.',
  'Search device names': 'Caută după numele dispozitivului',
  // --- What's New 0.4.10
  'A vehicle still finishing the other direction now shows when it can reach your stop, marked “on its way back”. Timetable times that no vehicle on the road can make are greyed out.':
    'Un vehicul care încă e pe sensul opus apare acum cu ora la care poate ajunge în stația ta, cu eticheta „vine din sens opus”. Orele din program pe care nu le poate face niciun vehicul de pe drum apar estompate.',
  'We don’t know a vehicle’s plate? When it is about to reach your stop, you can type it in. Once two people send the same plate, everyone sees it.':
    'Nu știm numărul de înmatriculare al unui vehicul? Când e aproape de stația ta, îl poți scrie tu. Când două persoane trimit același număr, îl văd toți.',
  'AC tab: shorter texts, and two new counters: the other OpenTB servers sharing with this one, and the reports they sent.':
    'Fila AC: texte mai scurte și două contoare noi: serverele OpenTB conectate cu acesta și rapoartele primite de la ele.',
  'The metro sign at Piața Unirii shows its lines in order: yellow M1, blue M2, red M3.':
    'Semnul de metrou de la Piața Unirii arată liniile în ordine: M1 galben, M2 albastru, M3 roșu.',
  'For admins: in the info.stb log, follow one device with ✓ and pick the days you want to see. The box that turns on AC sharing shows on admin devices too.':
    'Pentru administratori: în jurnalul info.stb poți urmări un singur dispozitiv cu ✓ și poți alege zilele pe care vrei să le vezi. Caseta care pornește partajarea AC apare și pe dispozitivele de administrator.',
  'Stops on the map are a little smaller again, and they shrink as you zoom out. Stops with several colours no longer look like a “no entry” sign.': 'Stațiile de pe hartă sunt din nou puțin mai mici și se micșorează când micșorezi harta. Stațiile cu mai multe culori nu mai arată ca semnul „accesul interzis”.',
  'The light lines across the map are gone.': 'Liniile deschise la culoare de pe hartă au dispărut.',
  'Simple mode: Back from a stop keeps what you typed and the stops near you. Searching Settings for “simple” finds it.': 'Modul simplu: când te întorci dintr-o stație, rămân ce ai scris și stațiile de lângă tine. Îl găsești și căutând „simplu” în Setări.',
  'For admins: when several devices share a name, you choose which of them get the message.': 'Pentru administratori: când mai multe dispozitive au același nume, alegi care dintre ele primesc mesajul.',
  // --- What's New 0.4.9
  'Simple mode: big buttons and large text, to see quickly when your bus comes. Turn it on at the top of Settings.': 'Modul simplu: butoane mari și text mare, ca să vezi repede când vine autobuzul. Îl pornești din partea de sus a Setărilor.',
  'Stops on the map are twice as big, so they are easier to tap.': 'Stațiile de pe hartă sunt de două ori mai mari, ca să le atingi mai ușor.',
  'The thin lines that crossed the map on some phones are gone.': 'Liniile subțiri care apăreau pe hartă pe unele telefoane au dispărut.',
  'For admins: the message list shows each name once and sends to all its devices. Devices nobody uses are removed by themselves after 90 days of use. The info.stb log can leave out the devices you pick.': 'Pentru administratori: lista de mesaje arată fiecare nume o singură dată și trimite la toate dispozitivele lui. Dispozitivele nefolosite se șterg singure după 90 de zile de folosire. Jurnalul info.stb poate ascunde dispozitivele pe care le alegi.',
  'Leave out': 'Ascunde',
  'Tap one or more days to see only them.': 'Atinge una sau mai multe zile ca să le vezi doar pe ele.',
  'All days': 'Toate zilele',
  '{n} days picked': '{n} zile alese',
  '✓ follows only that device: every other one is left out. ✗ hides a device’s throttles, if only it was in them, and its calls in the others.':
    '✓ urmărește doar acel dispozitiv: toate celelalte sunt ascunse. ✗ ascunde limitările în care a fost doar acel dispozitiv și apelurile lui din celelalte.',
  'Follow only {name}': 'Urmărește doar {name}',
  'Stop following only {name}': 'Nu mai urmări doar {name}',
  'Leave out {name}': 'Ascunde {name}',
  'Show {name} again': 'Arată din nou {name}',
  'Programs without a device id (e.g. the LED board)': 'Programe fără ID de dispozitiv (de ex. panoul LED)',
  // --- Device clean-up (Settings → Message a device)
  'Device': 'Dispozitiv',
  'Keep': 'Păstrează',
  'Keep {name}, never remove it': 'Păstrează {name}, nu-l șterge niciodată',
  'not seen yet': 'nevăzut încă',
  'seen today': 'văzut azi',
  'last seen {date}': 'văzut ultima dată pe {date}',
  '{n} devices use this name. They may belong to different people: untick “Send” for the ones that aren’t theirs.': '{n} dispozitive au acest nume. Pot fi ale unor oameni diferiți: debifează „Trimite” la cele care nu sunt ale lui.',
  'The clean-up wants to remove {n} unused devices at once. That is more than usual, so it is waiting for you.': 'Curățarea vrea să șteargă {n} dispozitive nefolosite deodată. Sunt mai multe decât de obicei, așa că te așteaptă pe tine.',
  'Remove them': 'Șterge-le',
  'Devices not seen for {days} days of use are removed by themselves ({one} if seen on one day only). Removed in the last 30 days: {n}.': 'Dispozitivele nevăzute {days} de zile de folosire se șterg singure ({one} dacă au fost văzute o singură zi). Șterse în ultimele 30 de zile: {n}.',
  'No device matches “{q}”.': 'Niciun dispozitiv nu se potrivește cu „{q}”.',
  'Sending…': 'Se trimite…',
  'Sending as': 'Trimiți ca',
  'This device needs a name to send reports.':
    'Dispozitivul are nevoie de un nume ca să trimită rapoarte.',
  'You’ve reported this vehicle twice today. Try again tomorrow.':
    'Ai raportat azi de două ori acest vehicul. Poți din nou mâine.',
  'You’ve sent 20 reports today, the daily limit. Try again tomorrow.':
    'Ai trimis azi 20 de rapoarte, limita pe o zi. Poți trimite altele mâine.',
  'This device’s name': 'Numele acestui dispozitiv',
  'Every device using OpenTB has a name, so the server can tell devices apart (in AC reports, for example). It stays on this server and is never shared.': 'Fiecare dispozitiv care folosește OpenTB are un nume, ca serverul să le deosebească, de exemplu la rapoartele de AC. Numele rămâne pe acest server și nu ajunge nicăieri altundeva.',
  'Device name': 'Numele dispozitivului',
  'Letters, digits, spaces and . _ \' - only.': 'Doar litere, cifre, spații și . _ \' -',
  'Cancel': 'Anulează',
  'Save': 'Salvează',
  'info.stb limits': 'Limitele info.stb',
  'info.stb gives each token a budget of calls. When it runs out, info.stb refuses the next call (a throttle); OpenTB gets a new token and carries on, or, if that is refused too, pauses every call for a while. Kept for the last {days} days.': 'info.stb dă fiecărui token un număr de cereri. Când numărul se termină, info.stb refuză cererea următoare (o limitare). Atunci OpenTB ia un token nou și continuă. Dacă și acesta e refuzat, OpenTB oprește toate cererile o vreme. Se păstrează ultimele {days:de} zile.',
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
  'Devices whose calls came before a throttle': 'Dispozitivele care au trimis cereri înainte de o limitare',
  'The server itself': 'Serverul însuși',
  'Unnamed device ({id})': 'Dispozitiv fără nume ({id})',
  'in {n} throttles': 'în {n:de} limitări',
  '{n} calls': '{n:de} cereri',
  'Every throttle, newest first': 'Toate limitările, întâi cele mai noi',
  'Paused {s} s': 'Pauză {s} s',
  'New token': 'Token nou',
  'call lost': 'cerere pierdută',
  'After {a} calls on the token; {b} calls in the minute before': 'După {a:de} cereri pe token · {b:de} cereri în minutul dinainte',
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
  'Passengers': 'Călători',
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
    'Nu ți-am găsit locația. Verifică dacă Localizarea e pornită, apoi încearcă din nou.',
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
  'Failed to load lines. {error}': 'Liniile nu s-au putut încărca. {error}',
  'No matching lines': 'Nicio linie găsită',
  'Try a different number or clear the search.': 'Încearcă alt număr sau șterge căutarea.',

  // --- Line detail page
  'Loading route…': 'Se încarcă traseul…',
  'Fetching route shape…': 'Se încarcă traseul…',
  'Couldn’t load route': 'Traseul nu s-a putut încărca',
  '{n} vehicles live · {stops} stops': '{n:de} vehicule în circulație · {stops:de} stații',
  '{n} vehicle live · {stops} stops': '{n} vehicul în circulație · {stops:de} stații',
  '{n} stops · timetable only': '{n:de} stații · doar orar',
  '{stops} stops · no live positions': '{stops:de} stații · fără poziții în timp real',
  '{stops} stops · loading vehicles…': '{stops:de} stații · se încarcă vehiculele…',
  'STB isn’t sending live positions right now, so no vehicles are shown. They’ll come back by themselves.':
    'STB nu trimite acum pozițiile în timp real, așa că nu apar vehicule. Vehiculele revin singure.',
  'STB isn’t sending live positions right now. Vehicles are shown where they were at {time}.':
    'STB nu trimite acum pozițiile în timp real. Vehiculele apar unde erau la {time}.',
  'STB isn’t sending live positions right now. These come from mo-bi.ro, live. Some vehicles may be missing.':
    'STB nu trimite acum pozițiile în timp real. Acestea vin de la mo-bi.ro, în timp real. Unele vehicule pot lipsi.',
  'STB isn’t sending live positions right now. Some come from mo-bi.ro, live; the others are shown where they were at {time}.':
    'STB nu trimite acum pozițiile în timp real. Unele vehicule vin de la mo-bi.ro, în timp real. Celelalte apar unde erau la {time}.',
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
  'Couldn’t reach the alerts feed.': 'Fluxul de anunțuri nu răspunde.',
  'Fetching from STB…': 'Se încarcă datele de la STB…',
  'All systems running normally.': 'Totul funcționează normal.',
  'STB isn’t sending alerts right now.': 'STB nu trimite anunțuri acum.',
  'STB isn’t sending alerts right now': 'STB nu trimite anunțuri acum',
  'Its feed has been empty since {time}, so there may be disruptions it isn’t reporting.':
    'Fluxul e gol din {time}. Pot exista perturbări pe care STB nu le anunță.',
  '{n} active alert': '{n} anunț activ',
  '{n} active alerts': '{n:de} anunțuri active',
  ' · just updated': ' · tocmai actualizat',
  'No active alerts': 'Niciun anunț activ',
  'The STB feed shows no service disruptions right now.':
    'Fluxul STB nu arată nicio perturbare acum.',

  // --- AC report page
  'Report AC status': 'Raportează starea AC',
  'Tell others if the AC works':
    'Spune-le celorlalți dacă merge AC-ul',
  'Is the AC broken, or working after all? Send the vehicle number. Each report is a vote, and the AC badge shows what most people said in the last few days.':
    'AC-ul e defect sau merge totuși? Trimite numărul vehiculului. Fiecare raport e un vot. Eticheta AC arată ce au spus cei mai mulți în ultimele zile.',
  'That\'s a lot of reports for one hour. Try again later.': 'Sunt prea multe rapoarte într-o oră. Încearcă din nou mai târziu.',
  'We don’t know vehicle {fleet}. Check the number; you can still send it.':
    'Nu știm vehiculul {fleet}. Verifică numărul. Îl poți trimite oricum.',
  'Shared with other servers:': 'Partajat cu alte servere:',
  'yes': 'da',
  'no': 'nu',
  'AC reports from other servers': 'Rapoarte de AC de pe alte servere',
  'Reports from other servers are off':
    'Rapoartele de pe alte servere sunt oprite',
  'Hide this for good? You’ll only see reports made on this server.':
    'Ascunzi mesajul definitiv? Vei vedea doar rapoartele făcute pe acest server.',
  'Hide it': 'Ascunde-l',
  'Keep showing it': 'Lasă-l afișat',
  'Only reports made here count. To also get other OpenTB servers’ reports, run this on the server:':
    'Contează doar rapoartele făcute aici. Ca să le primești și pe ale altor servere OpenTB, rulează pe server comanda:',
  'Server install (/srv/opentb):': 'Instalare pe server (/srv/opentb):',
  'From the OpenTB folder (Docker):': 'Din folderul OpenTB (Docker):',
  'From the OpenTB folder (Kubernetes):': 'Din folderul OpenTB (Kubernetes):',
  'Copy': 'Copiază',
  'Copied': 'Copiat',
  'Sharing goes through public Nostr relays: this server sends a signed summary of its AC and heating votes and reads the other servers’. Only vehicle numbers and vote totals go out, never who reported.':
    'Partajarea merge prin releuri Nostr publice: serverul trimite un rezumat semnat al voturilor de AC și de încălzire și le citește pe ale celorlalte. Se trimit doar numerele vehiculelor și totalurile, niciodată cine a raportat.',
  'This server’s key:': 'Cheia acestui server:',
  'AC reports': 'Rapoarte AC',
  // --- Heating (lib/climate: while today's median is below 18 °C)
  'Heating': 'Încălzire',
  'Heating confirmed': 'Încălzire confirmată',
  'Heating broken': 'Încălzire defectă',
  'Heating working': 'Încălzire funcțională',
  'No heating': 'Fără încălzire',
  'Has heating': 'Are încălzire',
  // --- Vehicle card (VehicleInfoPanel)
  'Arrives': 'Sosește',
  'Distance': 'Distanță',
  'No heating data for this vehicle': 'Nu avem date despre încălzire pentru acest vehicul',
  'Was the heating actually broken on this trip?': 'Încălzirea chiar era defectă în această cursă?',
  'Was the heating actually working on this trip?': 'Încălzirea chiar funcționa în această cursă?',
  'Report heating status': 'Raportează starea încălzirii',
  'Tell others if the heating works': 'Spune-le celorlalți dacă merge încălzirea',
  'Is the heating broken, or working after all? Send the vehicle number. Each report is a vote, and the heating badge shows what most people said in the last few days.':
    'Încălzirea e defectă sau merge totuși? Trimite numărul vehiculului. Fiecare raport e un vot. Eticheta de încălzire arată ce au spus cei mai mulți în ultimele zile.',
  'Heating reports': 'Rapoarte de încălzire',
  'Heating reports from other servers': 'Rapoarte de încălzire de pe alte servere',
  'On cold days, when the day’s typical temperature in Bucharest is below 18 °C, the AC tab becomes the Heating tab and the snowflake becomes heat waves. Heating reports work the same way.':
    'În zilele reci, când temperatura obișnuită a zilei în București e sub 18 °C, fila AC devine fila Încălzire, iar fulgul devine valuri de căldură. Rapoartele de încălzire funcționează la fel.',
  'Your device’s name': 'Numele dispozitivului tău',
  'Server address': 'Adresa serverului',
  'App updates': 'Actualizări aplicație',
  'App version {v}': 'Versiunea aplicației {v}',
  'Updates download and install inside the app.': 'Actualizările se descarcă și se instalează în aplicație.',
  'Check for updates': 'Caută actualizări',
  'Update available': 'Actualizare disponibilă',
  'OpenTB {v}, about {mb} MB': 'OpenTB {v}, circa {mb} MB',
  'Update': 'Actualizează',
  'Later': 'Mai târziu',
  'Fixed: when several vehicles wait at the end of their line, the stop now shows each one on its own card, with the time it is due to leave. That trip no longer appears a second time in the list. Vehicles coming in to the end of their line show an arrival time again.':
    'Reparat: când mai multe vehicule așteaptă la capătul liniei, stația arată acum fiecare vehicul separat, cu ora la care trebuie să plece. Cursa lui nu mai apare încă o dată în listă. Vehiculele care se apropie de capătul liniei au din nou o oră de sosire.',
  'The app is faster, especially on phones. It starts sooner, busy stops show their first lines sooner, and Map and Lines don’t load again when you come back to them. The falling snow also takes less work.':
    'Aplicația e mai rapidă, mai ales pe telefon. Pornește mai repede, stațiile cu multe linii își arată mai devreme primele linii, iar Harta și Liniile nu se mai încarcă din nou când revii la ele. Și ninsoarea solicită mai puțin telefonul.',
  'In the Android app, a slim bar above the tabs tells you when there is an update. Tap Update to install it, or Later to be asked again tomorrow.':
    'În aplicația Android, o bară subțire deasupra filelor îți spune când există o actualizare. Atinge „Actualizează” ca s-o instalezi. Dacă atingi „Mai târziu”, bara apare din nou mâine.',
  'In the Android app, this list of changes now opens after you install the update. Before, it could open while you still had the old version.':
    'În aplicația Android, lista de noutăți se deschide acum după ce instalezi actualizarea. Înainte se putea deschide când aveai încă versiunea veche.',
  'In the Android app, an update that stopped halfway, or that you cancelled, picks up where it left off.':
    'În aplicația Android, o actualizare întreruptă sau anulată continuă de unde a rămas.',
  'Update to {v}': 'Actualizează la {v}',
  'Checking…': 'Se verifică…',
  'Couldn’t check for updates. Check your connection and try again.': 'Nu am putut căuta actualizări. Verifică conexiunea și încearcă din nou.',
  'Downloading the update at the top of the screen. You can keep using OpenTB meanwhile; Android may ask you to confirm it.':
    'Actualizarea se descarcă, iar progresul apare sus pe ecran. Poți folosi OpenTB între timp. Android poate să-ți ceară confirmarea.',
  'This version of the app can’t download it by itself: install the new APK by hand once, and later updates happen right here.':
    'Această versiune a aplicației nu poate descărca singură actualizarea. Instalează o dată de mână noul APK. Apoi actualizările următoare se fac chiar aici.',
  'Version {v} is available.': 'Versiunea {v} este disponibilă.',
  'You have the latest version.': 'Ai cea mai nouă versiune.',
  'The home network and internet addresses this app connects to.': 'Adresele de acasă și de pe internet la care se conectează aplicația.',
  'Change': 'Schimbă',
  'Changes the logo in the app and on your home screen. The home-screen icon changes when you leave the app.': 'Schimbă logo-ul din aplicație și de pe ecranul principal. Pictograma de pe ecranul principal se schimbă când ieși din aplicație.',
  'Changes the logo in the app and on your home screen. The home-screen icon changes when OpenTB restarts.':
    'Schimbă logo-ul din aplicație și de pe ecranul principal. Pictograma de pe ecranul principal se schimbă când OpenTB repornește.',
  'Changes the logo in the app right away. iPhones keep the home-screen icon OpenTB had when it was added: to change it, remove OpenTB from the Home Screen and add it again (Share, then Add to Home Screen).':
    'Schimbă imediat logo-ul din aplicație. iPhone-ul păstrează pictograma pe care o avea OpenTB când l-ai adăugat. Ca s-o schimbi, scoate OpenTB de pe ecranul principal și adaugă-l din nou (Partajează, apoi Adaugă pe ecranul principal).',
  'Changes the logo in the app right away. Chrome changes the home-screen icon by itself the next time it checks OpenTB, usually within a day of opening it, and may ask you first.':
    'Schimbă imediat logo-ul din aplicație. Chrome schimbă singur pictograma de pe ecranul principal data viitoare când verifică OpenTB, de obicei în cel mult o zi de când îl deschizi. Te poate întreba înainte.',
  'The home-screen icon changes when OpenTB restarts.': 'Pictograma de pe ecranul principal se schimbă când OpenTB repornește.',
  'Restart OpenTB': 'Repornește OpenTB',
  'e.g. Andrei’s phone': 'de exemplu, Telefonul lui Andrei',
  'Type your device’s name above to send a report.': 'Scrie mai sus numele dispozitivului ca să trimiți un raport.',
  'Type your device’s name to see its reports': 'Scrie numele dispozitivului ca să-i vezi rapoartele',
  'Reports from {name}': 'Rapoarte de pe {name}',
  'Servers sharing with this one': 'Servere conectate cu acesta',
  'Reports from other servers': 'Rapoarte de pe alte servere',
  'All reports on this server': 'Toate rapoartele de pe acest server',
  'Tap to see them': 'Atinge ca să le vezi',
  'No reports yet': 'Niciun raport încă',
  '{n} report': '{n} raport',
  '{n} reports': '{n:de} rapoarte',
  'The newest {n} of {total}': 'Ultimele {n} din {total}',
  'Couldn’t load the reports': 'Rapoartele nu s-au putut încărca',
  'before device names': 'dinainte de numele dispozitivelor',
  'AC working': 'AC funcțional',
  'Vehicle {fleet}': 'Vehiculul {fleet}',
  'on, reconnecting to the relays…': 'pornit, se reconectează la releuri…',
  'on, connecting…': 'pornit, se conectează…',
  'Vehicles with no model': 'Vehicule fără model',
  'Fleet numbers seen live that have no model, grouped by nearby numbers. The newest are first. Add a range to data/ranges.csv to give them a model and AC information.':
    'Numere de parc văzute în trafic care nu au model, grupate după numerele apropiate. Cele mai noi sunt primele. Adaugă un interval în data/ranges.csv ca să primească model și informații despre AC.',
  'Every vehicle seen has a model.': 'Toate vehiculele văzute au model.',
  '1 vehicle': '1 vehicul',
  '{n} vehicles': '{n:de} vehicule',
  'Lines: {lines}': 'Linii: {lines}',
  'First seen {first} · last seen {last}': 'Văzut prima dată {first} · ultima dată {last}',
  'last sent at {time} to {n}/{total} relays': 'ultima trimitere la {time}, către {n}/{total} releuri',
  '{n} requests since {time}': '{n:de} cereri din {time}',
  'API status': 'Starea API-urilor',
  'Right now': 'Acum',
  'Works': 'Răspunde',
  'Down': 'Nu răspunde',
  'Last answer {time}': 'Ultimul răspuns: {time}',
  'Not asked yet': 'Încă nu a fost întrebat',
  'Outages': 'Căderi',
  'No outages seen yet.': 'Nicio cădere până acum.',
  'Going on': 'În desfășurare',
  'Frozen (answers, nothing moves)': 'Blocat (răspunde, dar nimic nu se mișcă)',
  '{n} min': '{n} min',
  'mo-bi kept working': 'mo-bi a mers în continuare',
  'mo-bi went down too': 'a căzut și mo-bi',
  'mo-bi partly worked': 'mo-bi a mers doar uneori',
  'info.stb kept working': 'info.stb a mers în continuare',
  'info.stb went down too': 'a căzut și info.stb',
  'info.stb partly worked': 'info.stb a mers doar uneori',
  'Outages are checked once a minute, when nobody is using the app. The list keeps the last 50.':
    'Căderile se verifică o dată pe minut, când nu folosește nimeni aplicația. Lista păstrează ultimele 50.',
  '{n} waiting, counts from {date}': '{n} în așteptare, contează din {date}',
  'Only reports made on this server show here. Ask whoever runs it to turn on sharing with other OpenTB servers.':
    'Aici apar doar rapoartele făcute pe acest server. Cere-i celui care îl administrează să pornească partajarea cu alte servere OpenTB.',
  'Ask the admin to turn it on': 'Cere-i administratorului să o pornească',
  'Sent ×{n}': 'Trimis ×{n}',
  'Please turn on AC report sharing with other OpenTB servers.':
    'Te rog pornește partajarea rapoartelor AC cu alte servere OpenTB.',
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
  'Confirmed working. Thanks!': 'Confirmat că merge. Mulțumim!',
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
    'În timp real = doar GPS. Orar = doar programul. Ambele = cele mai multe informații.',
  'Vehicles per line': 'Vehicule pe linie',
  'How many upcoming arrivals to show under each line at a stop. Live entries fill first.':
    'Câte sosiri apar sub fiecare linie, într-o stație. Întâi apar cele în timp real.',
  'Map vehicles per line': 'Vehicule pe hartă, pe linie',
  'When a stop is selected, how many live vehicles per line to plot on the map. 0 disables the overlay entirely. Capped by the panel setting above.':
    'Când e deschisă o stație, câte vehicule în timp real apar pe hartă pentru fiecare linie. Cu 0, nu apare niciunul. Nu poate depăși setarea de mai sus.',
  'Look-ahead window': 'Interval de căutare',
  'How far into the future arrivals can surface, night lines included. A shorter window keeps the panel to what is about to happen.':
    'Cât de departe în timp pot apărea sosirile, inclusiv la liniile de noapte. Cu un interval scurt, panoul arată doar ce urmează imediat.',
  'Appearance': 'Aspect',
  'Theme': 'Temă',
  'Dark': 'Întunecat',
  'Light': 'Luminos',
  'AMOLED': 'AMOLED',
  'Dark is the default. Light swaps the palette and lightens the map. AMOLED drops the same dark palette onto true black, which saves power on OLED phone screens.':
    'Întunecat e tema implicită. Luminos schimbă culorile și luminează harta. AMOLED pune aceleași culori întunecate pe negru complet. Pe ecranele OLED consumă mai puțină baterie.',
  'Language': 'Limbă',
  'Language of the interface.': 'Limba interfeței.',
  'Use the device language': 'Folosește limba dispozitivului',
  'Romanian if your phone or browser is set to Romanian, English otherwise. Picking a language above turns this off.':
    'Română, dacă telefonul sau browserul e în română, altfel engleză. Dacă alegi o limbă mai sus, opțiunea se oprește.',
  'App logo': 'Logo-ul aplicației',
  'Changes the logo in the app and the browser tab right away. The home-screen icon uses the logo chosen when you install the app; reinstall to change it.':
    'Schimbă imediat logo-ul din aplicație și din fila browserului. Pictograma de pe ecranul principal folosește logo-ul ales la instalare. Ca s-o schimbi, reinstalează aplicația.',
  'A · Black, green O': 'A · Negru, O verde',
  'B · Green, white O': 'B · Verde, O alb',
  'C · White, black O': 'C · Alb, O negru',
  'D · Black, white O': 'D · Negru, O alb',
  'In-app logo': 'Logo-ul din aplicație',
  'Home-screen icon': 'Pictograma de pe ecranul principal',
  'In the app': 'În aplicație',
  'Home screen': 'Ecran principal',
  'Smooth vehicle movement': 'Mișcare lină a vehiculelor',
  'On route: live vehicles drive along their line until the next position comes in. Glide: a short slide to each new position. Off: they jump to it. With battery saver on, On route works like Glide.': 'Pe traseu: vehiculele în timp real merg pe traseul liniei până vine următoarea poziție. Alunecare: alunecă scurt spre fiecare poziție nouă. Oprit: sar direct la ea. Când economisirea bateriei este pornită, „Pe traseu” funcționează ca „Alunecare”.',
  'On route': 'Pe traseu',
  'Glide': 'Alunecare',
  'One question': 'O întrebare',
  'How do you like the new vehicle movement?': 'Îți place noua mișcare a vehiculelor?',
  'Compared with before, how accurate and useful is it?': 'Față de înainte, cât de precisă și de utilă este?',
  '{n} out of 5': '{n} din 5',
  'Much worse': 'Mult mai slabă',
  'Much better': 'Mult mai bună',
  'Remind me later': 'Amintește-mi mai târziu',
  'Thank you!': 'Mulțumim!',
  'Vehicle movement ratings': 'Note pentru mișcarea vehiculelor',
  'Couldn’t load the ratings. Try again later.': 'Notele nu s-au încărcat. Încearcă din nou mai târziu.',
  'After 20 minutes of use, OpenTB asks how accurate and useful the new movement is compared with before. 1 is much worse, 5 is much better.': 'După 20 de minute de folosire, OpenTB întreabă cât de precisă și de utilă este noua mișcare față de înainte. 1 înseamnă mult mai slabă, 5 înseamnă mult mai bună.',
  'No answers yet.': 'Încă nu a răspuns nimeni.',
  'Average score': 'Nota medie',
  'out of 5': 'din 5',
  'Answers': 'Răspunsuri',
  '{n} answer': '{n} răspuns',
  '{n} answers': '{n:de} răspunsuri',
  'Between two updates, live vehicles now drive along their line. Before, they slid for a second and then stood still. To get the old movement back, open Settings, Map and choose Glide under Smooth vehicle movement.': 'Între două actualizări, vehiculele în timp real merg acum pe traseul liniei. Înainte alunecau o secundă și apoi stăteau pe loc. Dacă vrei mișcarea veche, deschide Setări, Hartă și alege „Alunecare” la „Mișcare lină a vehiculelor”.',
  'After 20 minutes of use, OpenTB asks people who used it before this update to rate the new vehicle movement from 1 to 5. Admins are not asked. The scores are in Settings, Vehicle movement ratings.': 'După 20 de minute de folosire, OpenTB le cere celor care îl foloseau și înainte de această actualizare o notă de la 1 la 5 pentru noua mișcare a vehiculelor. Administratorii nu sunt întrebați. Notele sunt în Setări, la „Note pentru mișcarea vehiculelor”.',
  'Debug': 'Depanare',
  'Show data source overlay': 'Arată sursa datelor pe hartă',
  'Floating badge in the corner of the map showing whether the polyline, stops, and vehicles came from info.stb or from a GTFS fallback.':
    'O etichetă în colțul hărții care arată dacă traseul, stațiile și vehiculele vin de la info.stb sau din GTFS, ca rezervă.',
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
    'Unele pictograme ale vehiculelor din aplicație sunt elemente grafice create de STB și preluate de la STB. Una dintre ele e recolorată. Celelalte au fost desenate pentru OpenTB.',
  'The live data API does not belong to STB. It is developed and run by TPBI (Asociatia de Dezvoltare Intercomunitara Zona Metropolitana Bucuresti) through maps.mo-bi.ro.':
    'API-ul cu date în timp real nu aparține STB. TPBI (Asociația de Dezvoltare Intercomunitară Zona Metropolitană București) îl dezvoltă și îl administrează, prin maps.mo-bi.ro.',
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
  'Open a stop and tap the star next to its name to save it here.': 'Deschide o stație și atinge steaua de lângă numele ei ca s-o salvezi aici.',
  'Add to favourites': 'Adaugă la favorite',
  'Remove from favourites': 'Scoate din favorite',
  'Save these stops to favourites': 'Salvează aceste stații la favorite',
  'Remove these stops from favourites': 'Scoate aceste stații din favorite',
  'Stops open together': 'Stații deschise împreună',
  '{n} stops open together': '{n} stații deschise împreună',
  'info.stb is down. Showing timetables.': 'info.stb nu răspunde. Afișăm programul.',
  'Attach files': 'Atașează fișiere',
  'Up to 10 MB': 'Până la 10 MB',
  '{used} of 10 MB': '{used} din 10 MB',
  'Files can be 10 MB in all.': 'Fișierele pot avea cel mult 10 MB în total.',
  'Remove {name}': 'Elimină {name}',
  // --- Messages to one device (components/DeviceMessages)
  'Message a device': 'Mesaj către un dispozitiv',
  'A message from {name}': 'Un mesaj de la {name}',
  'A message for you': 'Un mesaj pentru tine',
  'Couldn’t load the picture': 'Imaginea nu s-a putut încărca',
  '{n} more': 'Încă {n}',
  'Next': 'Următorul',
  'To': 'Către',
  'Pick a device': 'Alege un dispozitiv',
  'no notifications': 'fără notificări',
  'Your message (optional with a picture)': 'Mesajul tău (opțional, dacă trimiți o imagine)',
  'Message': 'Mesaj',
  'Pictures can be 10 MB at most.': 'Imaginea poate avea cel mult 10 MB.',
  'Change picture': 'Schimbă imaginea',
  'Add a GIF or picture': 'Adaugă un GIF sau o imagine',
  'Also send a notification': 'Trimite și o notificare',
  'This device has notifications off: the message shows the next time OpenTB opens there.': 'Dispozitivul are notificările oprite. Mesajul apare când OpenTB se deschide data viitoare pe el.',
  'It shows full screen the next time OpenTB opens on that device.': 'Mesajul apare pe tot ecranul când OpenTB se deschide data viitoare pe acel dispozitiv.',
  'Sent to {name}, with a notification. It shows when OpenTB opens there.': 'Trimis către {name}, cu notificare. Apare când OpenTB se deschide pe el.',
  'Sent to {name}. It shows when OpenTB opens there.': 'Trimis către {name}. Apare când OpenTB se deschide pe el.',
  'Sent': 'Trimise',
  'from {name}': 'de la {name}',
  'Seen {time}': 'Văzut {time}',
  'Not seen yet': 'Nevăzut încă',
  'Hide picture': 'Ascunde imaginea',
  'Show picture': 'Arată imaginea',
  'Take back': 'Retrage',
  'Only for admins.': 'Doar pentru administratori.',
  'Send one device a message with a GIF or picture, by its name (Settings, for admins). It shows full screen the next time OpenTB opens there, with a notification if it has them on.': 'Trimite unui dispozitiv, după nume, un mesaj cu un GIF sau o imagine (Setări, pentru administratori). Mesajul apare pe tot ecranul când OpenTB se deschide data viitoare pe el, cu notificare dacă are notificările pornite.',
  'Couldn’t open': 'Nu s-a deschis',
  'Add stop': 'Adaugă stație',
  'Other stops here ({n})': 'Alte stații de aici ({n})',
  'Up to {n} stops can be open at once.': 'Pot fi deschise cel mult {n} stații deodată.',
  'On the map': 'Pe hartă',
  'Show on map': 'Arată pe hartă',
  'The vehicle type buttons around a selected stop are back where they were.': 'Butoanele cu tipuri de vehicule din jurul stației selectate sunt din nou unde erau.',
  'Show all stops': 'Arată toate stațiile',
  'Show #{fleet} on the map': 'Arată #{fleet} pe hartă',
  'A stop’s Timetable no longer closes by itself, and it looks like a line’s: the next departure first, then the day hour by hour. With several stops open, pick the stop at the top.': 'Programul unei stații nu se mai închide singur și arată ca programul unei linii: întâi următoarea plecare, apoi ziua, oră cu oră. Dacă ai mai multe stații deschise, alege stația sus.',
  'Several stops open: “Show on map” on a card shows only that stop, its lines and vehicles. Press it again to see all the stops.': 'Când ai mai multe stații deschise, „Arată pe hartă” de pe un card arată doar acea stație, cu liniile și vehiculele ei. Apasă din nou ca să vezi toate stațiile.',
  'Tap a vehicle’s picture in the arrivals to see it up close on the map.': 'Atinge imaginea unui vehicul din sosiri ca să-l vezi de aproape pe hartă.',
  'A stop’s Timetable scrolls on phones again, and picking a line in it no longer closes the stop.': 'Orarul unei stații se poate derula din nou pe telefon. Dacă alegi o linie în el, stația nu se mai închide.',
  'Tap anywhere on a vehicle’s card in the arrivals to see it up close in the middle of the map, on the Lines tab too.': 'Atinge oriunde pe cardul unui vehicul din sosiri ca să-l vezi de aproape, în mijlocul hărții. Merge și în fila Linii.',
  'At metro stations on several lines, the colours of the M sign sit in the same order as the line buttons around it.': 'La stațiile de metrou cu mai multe linii, culorile semnului M sunt în aceeași ordine ca butoanele liniilor din jurul lui.',
  'With several stops open, the vehicle type buttons around them stay hidden.': 'Când ai mai multe stații deschise, butoanele cu tipul de vehicul din jurul lor nu mai apar.',
  'The orange machine’s picture now shows where to hold the card: under the screen, just above the round reader.': 'Imaginea taxatorului portocaliu arată acum unde ții cardul: sub ecran, chiar deasupra cititorului rotund.',
  'Saved groups of stops no longer show as a star on the map; open them from the favourites button.': 'Grupurile de stații salvate nu mai apar ca stea pe hartă. Le deschizi din butonul de favorite.',
  'Close {name}': 'Închide {name}',
  'Tap a stop to add it': 'Atinge o stație ca s-o adaugi',
  'Several stops at once': 'Mai multe stații deodată',
  'Open a stop, then tap “Other stops here”: the rest of its station opens too, nearest first.':
    'Deschide o stație, apoi atinge „Alte stații de aici”. Se deschid și celelalte stații din același loc, întâi cele mai apropiate.',
  'Or tap “Add stop”, then any other stop on the map.':
    'Sau atinge „Adaugă stație”, apoi orice altă stație de pe hartă.',
  'Up to 4 stops show one under the other, each with its own arrivals. The map shows the vehicles coming to each of them, and zooms in or out to fit them all.':
    'Până la 4 stații apar una sub alta, fiecare cu sosirile ei. Harta arată vehiculele care vin spre fiecare și se mărește sau se micșorează ca să le cuprindă pe toate.',
  'Tap the star to save them together. The star at the top of the map opens them all again.':
    'Atinge steaua ca să le salvezi împreună. Steaua din partea de sus a hărții le deschide pe toate din nou.',
  'Handy when changing lines: see the stop you get off at and the one you change to.':
    'Util când schimbi linia: vezi stația unde cobori și stația unde schimbi.',
  'The × beside a stop’s name closes only that stop.':
    'Butonul × de lângă numele unei stații închide doar acea stație.',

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
    'Unde e loc, cardurile vehiculelor arată toate detaliile, chiar și fără date: AC necunoscut, călători necunoscuți, număr de înmatriculare necunoscut. Pe ecrane mici sau cu opțiunea oprită, arată doar ce se știe.',
  'Unknown plate': 'Număr necunoscut',
  'Add it': 'Adaugă-l',
  'Add a registration plate': 'Adaugă un număr de înmatriculare',
  'Find the vehicle, then type the number on its plate': 'Caută vehiculul, apoi scrie numărul de pe plăcuță',
  'Fill in what you know. A field fills itself in when only one answer fits the others.': 'Completează ce știi. Un câmp se completează singur când se potrivește un singur răspuns.',
  'Found automatically: {value}': 'Găsit automat: {value}',
  'Any': 'Oricare',
  'e.g. 385': 'de ex. 385',
  'Only vehicles without a plate': 'Doar vehiculele fără număr',
  '#{fleet} already has the plate {plate}.': 'Vehiculul #{fleet} are deja numărul {plate}.',
  'Could not load the vehicles.': 'Nu s-au putut încărca vehiculele.',
  'Loading vehicles…': 'Se încarcă vehiculele…',
  'No vehicle matches': 'Niciun vehicul nu se potrivește',
  '1 vehicle matches': 'Se potrivește 1 vehicul',
  '{n} vehicles match': 'Se potrivesc {n} vehicule',
  'showing the first {n}': 'se văd primele {n}',
  'now on line {line}': 'acum pe linia {line}',
  'last seen on line {line}': 'văzut ultima dată pe linia {line}',
  'no plate yet': 'fără număr',
  'Plate of #{fleet}:': 'Numărul de înmatriculare al vehiculului #{fleet}:',
  'Know the plate of a vehicle with no plate in OpenTB?': 'Știi numărul de înmatriculare al unui vehicul care nu-l are în OpenTB?',
  'Passengers on board not known': 'Nu se știe câți călători sunt la bord',
  'Unknown model': 'Model necunoscut',
  'Filled in: {line} #{fleet} is next to you. Check the number inside the vehicle.':
    'Completat: {line} #{fleet} e lângă tine. Verifică numărul din vehicul.',
  'Filled in: {line} #{fleet} was coming to the stop you watched. Check the number inside the vehicle.':
    'Completat: {line} #{fleet} venea în stația urmărită. Verifică numărul din vehicul.',
  'Filled in: {line} #{fleet} was next to you on the line you followed. Check the number inside the vehicle.':
    'Completat: {line} #{fleet} era lângă tine pe linia urmărită. Verifică numărul din vehicul.',
  'Not this one': 'Nu e acesta',
  'Is this the right number?':
    'E numărul corect?',
  'Beyond InfoTB':
    'Dincolo de InfoTB',
  'What only OpenTB does, and how to use it':
    'Ce face doar OpenTB și cum îl folosești',
  'A tour of what only OpenTB does, with pictures':
    'Un tur cu imagini prin ce face doar OpenTB',
  'InfoTB plans your trips and shows each line’s vehicles. OpenTB adds what follows. Tap one to go straight to it.':
    'InfoTB îți planifică drumul și arată vehiculele fiecărei linii. OpenTB adaugă tot ce urmează. Atinge un subiect ca să mergi direct la el.',
  'Good to know':
    'Bine de știut',
  'Screenshots from OpenTB itself; live data changes all the time, so yours will look a little different.':
    'Capturi de ecran din OpenTB. Datele în timp real se schimbă mereu, așa că la tine vor arăta puțin altfel.',
  'Vehicles coming to your stop':
    'Vehiculele care vin spre stația ta',
  'Tap a stop on the map, or find it with the search.':
    'Atinge o stație pe hartă sau caut-o.',
  'The vehicles on their way there show up on the map, each with the stretch of route it still has to drive.':
    'Vehiculele care vin spre ea apar pe hartă, fiecare cu bucata de traseu pe care o mai are de parcurs.',
  'The map follows them as they come. Move it yourself and it stays where you put it.':
    'Harta le urmărește cât se apropie. Dacă muți harta, rămâne unde ai lăsat-o.',
  'Each vehicle, and its route, carries its line number; lines of one colour get different shades.':
    'Fiecare vehicul și traseul lui au numărul liniei. Liniile cu aceeași culoare primesc nuanțe diferite.',
  'Tap a vehicle on the map to see its details.':
    'Atinge un vehicul pe hartă ca să-i vezi detaliile.',
  'Settings, Arrivals: turn this off, or pick how many vehicles per line to show.':
    'Setări, Sosiri: oprește afișarea sau alege câte vehicule pe linie apar.',
  'Know your vehicle before it arrives':
    'Află ce vehicul vine, înainte să ajungă',
  'Every live arrival shows the vehicle: its model, fleet number, plate and how far away it is.':
    'Fiecare sosire în timp real arată vehiculul: modelul, numărul de parc, numărul de înmatriculare și cât de departe e.',
  'The snowflake tells you about its air conditioning: has AC, no AC, or confirmed working or reported broken by other riders.':
    'Fulgul arată aerul condiționat: are AC, nu are AC, ori alți călători l-au confirmat funcțional sau l-au raportat defect.',
  'The person icon shows how many passengers are on board, on vehicles that count them.':
    'Omulețul arată câți călători sunt la bord, la vehiculele care îi numără.',
  'Report the AC':
    'Raportează aerul condiționat',
  'Open the AC tab at the bottom.':
    'Deschide fila AC din partea de jos.',
  'Reports go out under your device’s name, asked for when you first open the app. A device can report the same vehicle twice a day, and send 20 reports a day in all.':
    'Rapoartele pleacă sub numele dispozitivului tău, pe care aplicația îl cere la prima deschidere. Un dispozitiv poate raporta același vehicul de două ori pe zi și poate trimite 20 de rapoarte pe zi în total.',
  'Type the vehicle’s number: it is on the vehicle, and on its card in the arrivals.':
    'Scrie numărul vehiculului: e pe vehicul și pe cardul lui din sosiri.',
  'Tap whether the AC works or is broken. Everyone sees it on that vehicle.':
    'Alege dacă AC-ul merge sau e defect. Toată lumea vede asta la acel vehicul.',
  'Light snow falls over the app until the end of January. Shake your phone for a snow globe.':
    'Până la sfârșitul lui ianuarie, ninge ușor peste aplicație. Scutură telefonul ca să vezi un glob de zăpadă.',
  'Shaking isn’t allowed. You can allow motion for this site in Safari’s settings.':
    'Scuturarea nu e permisă. Poți permite mișcarea pentru acest site din setările Safari.',
  'Allow shaking': 'Permite scuturarea',
  'Search stops and vehicles': 'Caută stații și vehicule',
  'Search for a stop or vehicle': 'Caută o stație sau un vehicul',
  'No stop or vehicle matches “{q}”': 'Nicio stație și niciun vehicul nu se potrivesc cu „{q}”',
  'Not seen on a line yet': 'Încă nu a fost văzut pe o linie',
  'Running now on line {line}': 'Circulă acum pe linia {line}',
  'Last seen on line {line}': 'Văzut ultima dată pe linia {line}',
  // Invites, keys for programs and rename requests (AccessGate, AccessAdmin).
  'A new device now needs an invite from one of the server’s admins: a code, or a link with the code in it. Devices that already use the server keep working.':
    'Un dispozitiv nou are nevoie acum de o invitație de la un administrator al serverului: un cod sau un link cu codul. Dispozitivele care folosesc deja serverul merg în continuare.',
  'An admin can ask for a new name for your device, with a message. Until you give one, OpenTB shows only that message.':
    'Un administrator îți poate cere un nume nou pentru dispozitiv, cu un mesaj. Până dai un nume nou, OpenTB arată doar acel mesaj.',
  'Too many tries. Wait a few minutes, then try again.':
    'Prea multe încercări. Așteaptă câteva minute, apoi încearcă din nou.',
  'That code doesn’t work. It may have been used already, or be more than 7 days old.':
    'Codul nu merge. Poate a fost deja folosit sau are mai mult de 7 zile.',
  'You need an invite': 'Ai nevoie de o invitație',
  'This OpenTB server is for invited devices. Ask one of its admins for an invite, then type its code here, or open the link they sent you.':
    'Acest server OpenTB este doar pentru dispozitive invitate. Cere o invitație unui administrator al serverului. Apoi scrie codul aici sau deschide linkul primit.',
  'Invite code': 'Codul invitației',
  'Name this device, so the server can tell it apart. The name stays on this server.':
    'Dă un nume acestui dispozitiv, ca serverul să îl recunoască. Numele rămâne pe acest server.',
  'Admin? Sign in': 'Ești administrator? Conectează-te',
  'Join': 'Intră',
  'Couldn’t save the new name. Try again.': 'Numele nou nu s-a salvat. Încearcă din nou.',
  'Give this device a new name': 'Dă un nume nou acestui dispozitiv',
  'An admin of this server asked for a new name for this device. OpenTB works again once you save one.':
    'Un administrator al serverului a cerut un nume nou pentru acest dispozitiv. OpenTB merge din nou după ce salvezi un nume nou.',
  '{name} wrote:': '{name} a scris:',
  'Its name now: {name}': 'Numele de acum: {name}',
  'Pick a name different from the one it has now.': 'Alege alt nume decât cel de acum.',
  'Invites for new devices': 'Invitații pentru dispozitive noi',
  'A device that hasn’t used this server before needs an invite. Each invite works once, on one device, for 7 days. It lets the device use the app. It doesn’t make anyone an admin.':
    'Un dispozitiv care nu a mai folosit acest server are nevoie de o invitație. Fiecare invitație merge o singură dată, pe un singur dispozitiv, timp de 7 zile. Invitația dă acces la aplicație. Nu face pe nimeni administrator.',
  'Works once, until {date}. Shown only now.': 'Merge o singură dată, până la {date}. Apare doar acum.',
  'Open invite, made by {name}': 'Invitație nefolosită, făcută de {name}',
  'Works until {date}': 'Merge până la {date}',
  'Keys for programs': 'Chei pentru programe',
  'A program with no device, such as an LED arrivals board or a script, uses a key instead of an invite. It works until you revoke it.':
    'Un program fără dispozitiv, de exemplu un panou LED cu sosiri sau un script, folosește o cheie în loc de invitație. Cheia merge până o revoci.',
  'For {label}. Send it as the {header} header, or add ?key=… to the address. Shown only now.':
    'Pentru {label}. Trimite cheia în antetul {header} sau adaugă ?key=… la adresă. Apare doar acum.',
  'Copy the key': 'Copiază cheia',
  'What it’s for, e.g. LED board': 'Pentru ce e, de exemplu panoul LED',
  'What the key is for': 'Pentru ce e cheia',
  'Make a key': 'Fă o cheie',
  'Made by {name} · last used {date}': 'Făcută de {name} · folosită ultima dată {date}',
  'Made by {name} · not used yet': 'Făcută de {name} · încă nefolosită',
  'Revoke': 'Revocă',
  'Asked for a new name': 'Li s-a cerut un nume nou',
  'These devices can’t use OpenTB until they give a new name. To ask a device for one, go to Message a device.':
    'Aceste dispozitive nu pot folosi OpenTB până nu primesc un nume nou. Ca să ceri un nume nou, deschide Mesaj către un dispozitiv.',
  '{name}: “{message}”': '{name}: „{message}”',
  'Asked {name} for a new name. It can’t use OpenTB until it gives one.':
    'Ai cerut un nume nou pentru {name}. Dispozitivul nu poate folosi OpenTB până nu primește un nume nou.',
  'Why it needs a new name (shown on the device)': 'De ce are nevoie de un nume nou (apare pe dispozitiv)',
  'Ask for a new name': 'Cere un nume nou',
  'The device shows your message and can’t use OpenTB until it gives a different name.':
    'Dispozitivul îți arată mesajul și nu poate folosi OpenTB până nu primește alt nume.',
  'It shows full screen on that device, which then can’t use OpenTB until it gives a new name.':
    'Mesajul apare pe tot ecranul dispozitivului. Apoi dispozitivul nu poate folosi OpenTB până nu primește un nume nou.',
  'Vehicle {fleet} isn’t running on this line right now.': 'Vehiculul {fleet} nu circulă acum pe această linie.',
  'To find a vehicle, type its number in the map’s search. Its line opens, with the vehicle on the map.':
    'Ca să găsești un vehicul, scrie numărul lui în căutarea de pe hartă. Se deschide linia lui, cu vehiculul pe hartă.',
  'Until the end of January, light snow falls over the app. Shake your phone for a snow globe. You can turn the snow off in Settings, Appearance.':
    'Până la sfârșitul lui ianuarie, ninge ușor peste aplicație. Scutură telefonul ca să vezi un glob de zăpadă. Poți opri zăpada din Setări, Aspect.',
  'The map’s search finds vehicles too. Type the number painted on a vehicle, and its line opens with the vehicle on the map.':
    'Căutarea de pe hartă găsește și vehicule. Scrie numărul de pe vehicul. Se deschide linia lui, cu vehiculul pe hartă.',
  'Tap a counter below the form to see its reports: one counts the reports sent from your device, the other every report on this server.':
    'Atinge un număr de sub formular ca să vezi rapoartele lui. Un număr arată rapoartele trimise de pe dispozitivul tău, celălalt toate rapoartele de pe acest server.',
  'A time for every vehicle':
    'Un timp pentru fiecare vehicul',
  'STB gives live times for about three vehicles per line. OpenTB times the others from where they are, marked “estimated”.':
    'STB dă timpul de sosire în timp real doar pentru cam trei vehicule pe linie. Pentru celelalte, OpenTB calculează timpul după poziția lor și îl marchează „estimat”.',
  'When you open a stop, its timetable shows at once; the live times replace it a few seconds later.':
    'Când deschizi o stație, programul ei apare imediat. După câteva secunde, îl înlocuiesc sosirile în timp real.',
  'Estimated times follow STB’s own running times. Like STB’s, they do not know about traffic.':
    'Timpii estimați folosesc duratele de parcurs ale STB. Ca și timpii STB, nu țin cont de trafic.',
  'One mode at a stop':
    'Un singur mijloc de transport într-o stație',
  'A stop served by several modes, or several metro lines, sends out a badge for each once there is room on the map.':
    'Unele stații au mai multe mijloace de transport sau mai multe magistrale de metrou. Când e loc pe hartă, au câte o insignă pentru fiecare.',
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
    'Atinge vremea ca să deschizi aplicația de vreme a telefonului.',
  'Settings, Map: choose up to 12 hours, or 0 to hide it. When they do not all fit, slide them sideways.':
    'Setări, Hartă: alege până la 12 ore, sau 0 ca să ascunzi vremea. Când orele nu încap toate, glisează-le în lateral.',
  'Warnings that clear themselves':
    'Avertizări care dispar singure',
  'A line with a problem (blocked, diverted) shows an orange warning in the arrivals, for as long as it lasts.':
    'O linie cu o problemă (blocată, deviată) are o avertizare portocalie în sosiri, cât timp durează problema.',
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
    'Alege taxatorul pe care îl vezi în vehicul, galben sau portocaliu, și urmează imaginile.',
  'Open a stop and tap its star to save it.':
    'Deschide o stație și atinge steaua ca s-o salvezi.',
  'The star at the top of the map lists your stops. Tap one to open it.':
    'Steaua din partea de sus a hărții îți arată stațiile salvate. Atinge una ca s-o deschizi.',
  'Your favourite stops show on the map as gold stars, even zoomed out.':
    'Stațiile tale favorite apar pe hartă ca stele aurii, chiar și când harta e micșorată.',
  'Late in the evening the arrivals reach past midnight: you see the first trips of the morning, from the right day’s timetable.':
    'Seara târziu, sosirile trec de miezul nopții: vezi primele curse de dimineață, după programul zilei potrivite.',
  'Bought a ticket by SMS? The ticket button counts down how long it is still valid. In the Android app, OpenTB can send the SMS for you.':
    'Ai cumpărat biletul prin SMS? Butonul de bilete arată cât timp mai e valabil. În aplicația Android, OpenTB poate trimite SMS-ul pentru tine.',
  'On a phone, drag the arrivals all the way up to fill the screen.':
    'Pe telefon, trage sosirile până sus ca să umple tot ecranul.',
  'More map, less panel':
    'Mai multă hartă, mai puțin panou',
  'On a phone, swipe the arrivals down to fold them to their header. Swipe up, or tap the handle, to bring them back.':
    'Pe telefon, glisează sosirile în jos ca să rămână doar antetul. Ca să revină, glisează în sus sau atinge mânerul.',
  'On a computer, drag the panel to the right, or use the arrow beside its star. Click the strip to bring it back.':
    'Pe calculator, trage panoul spre dreapta sau folosește săgeata de lângă stea. Ca să revină, dă clic pe bandă.',
  'While vehicles are shown, the top bar steps aside on phones so the map has more room.':
    'Pe telefon, cât timp apar vehiculele, bara de sus se ascunde, ca harta să aibă mai mult loc.',
  'Show arrivals': 'Arată sosirile',
  'Minimise arrivals': 'Minimizează sosirile',
  'Show vehicle': 'Arată vehiculul',
  'Minimise vehicle': 'Minimizează vehiculul',
  'Show panel': 'Arată panoul',
  'Minimise panel': 'Minimizează panoul',
  'Vehicles and routes on the map': 'Vehicule și trasee pe hartă',
  'With a stop selected, show its approaching vehicles and the routes they take on the map, and follow them. Off, the map shows only the stop.':
    'Când e deschisă o stație, harta arată vehiculele care vin spre ea și traseele lor și le urmărește. Dacă e oprit, harta arată doar stația.',
  'STB warnings on each line in the arrivals tab. A problem shows while it lasts, then for this long once it is solved; other notices for this long after they are posted. 0 turns them off there; the Alerts tab still lists them all.':
    'Avertizările STB de pe fiecare linie, în fila Sosiri. O problemă apare cât durează, apoi încă atâtea ore după ce s-a rezolvat. Celelalte anunțuri apar atâtea ore după ce au fost publicate. Cu 0, nu mai apar acolo. Fila Anunțuri le arată în continuare pe toate.',
  'No AC data for this vehicle': 'Nu avem date despre AC pentru acest vehicul',
  'estimated': 'estimat',
  'OpenTB’s estimate from where the vehicle is: info.stb gives no time for it.':
    'Estimarea OpenTB după poziția vehiculului: info.stb nu dă un timp pentru el.',
  'on its way back': 'vine din sens opus',
  'Still finishing the other direction. OpenTB’s estimate: the soonest it can be here.':
    'Încă e pe sensul opus. Estimarea OpenTB: cel mai devreme când poate ajunge aici.',
  'No vehicle on the way for this time right now': 'Acum nu e niciun vehicul pe drum pentru această oră',
  'We don’t know the plate of #{fleet}. Can you read it when it arrives?':
    'Nu știm numărul de înmatriculare al vehiculului #{fleet}. Îl poți citi când ajunge?',
  'Thank you! Plate {plate} sent.': 'Mulțumim! Am primit numărul {plate}.',
  'Change it ({n} min left)': 'Schimbă-l (mai ai {n} min)',
  'That doesn’t look like a plate. Write it like B-123-ABC.': 'Nu pare un număr de înmatriculare. Scrie-l așa: B-123-ABC.',
  'Not sent. Try again.': 'Nu s-a trimis. Încearcă din nou.',
  'Admin actions': 'Acțiuni de administrator',
  'reports stopped': 'raportări oprite',
  'Delete report': 'Șterge raportul',
  'Yes, delete it': 'Da, șterge-l',
  'Stop this device sending reports (the app still works):': 'Oprește raportările de pe acest dispozitiv (aplicația merge în continuare):',
  '1 hour': 'O oră',
  '1 day': 'O zi',
  '7 days': '7 zile',
  'For good': 'Definitiv',
  'Reports stopped until {when}': 'Raportări oprite până la {when}',
  'Reports stopped for good': 'Raportări oprite definitiv',
  'Allow again': 'Permite din nou',
  'You already sent this answer for this vehicle today. It counts once.':
    'Ai trimis deja acest răspuns pentru vehicul azi. Se numără o singură dată.',
  'An admin stopped reports from this device. The rest of the app still works.': 'Un administrator a oprit raportările de pe acest dispozitiv. Restul aplicației merge în continuare.',

  // --- Buying a ticket (TicketsPanel)
  'Back': 'Înapoi',
  'Buy a ticket': 'Cumpără bilet',
  'Points of sale': 'Puncte de vânzare',
  'Buy by SMS': 'Cumpără prin SMS',
  'OpenTB sends the SMS as soon as you tap a code, and starts the timer. It never reads your messages.':
    'OpenTB trimite SMS-ul imediat ce atingi un cod și pornește cronometrul. Nu îți citește niciodată mesajele.',
  'Ask me first each time': 'Întreabă-mă de fiecare dată',
  'The coloured line that runs along the route on a line’s page now moves more smoothly.':
    'Linia colorată care se mișcă pe traseu, pe pagina unei linii, merge acum mai fluid.',
  'Fixed: on a line’s page, the coloured line that runs along the route was dark and hard to see. It is bright again.':
    'Reparat: pe pagina unei linii, linia colorată care se mișcă pe traseu era întunecată și greu de văzut. Acum se vede din nou clar.',
  'Tap the OpenTB logo, on the map or on a line’s page, to open the guide to what OpenTB can do.':
    'Atinge logo-ul OpenTB, pe hartă sau pe pagina unei linii, ca să deschizi ghidul despre ce poate face OpenTB.',
  'Stops with many lines open faster the first time each day. Until now, OpenTB waited for the timetable of every line before it showed the stop.':
    'Stațiile cu multe linii apar mai repede când le deschizi prima dată într-o zi. Până acum, OpenTB aștepta orarul fiecărei linii și abia apoi afișa stația.',
  'Fixed: with a stop open, the times and the map could stand still for a few seconds after the green bar ran out. They now change every 10 seconds, just as the bar runs out.':
    'Reparat: cu o stație deschisă, orele și harta puteau rămâne pe loc câteva secunde după ce se termina bara verde. Acum se schimbă la fiecare 10 secunde, exact când se termină bara.',
  'Fixed: at stops where a line both starts and ends, such as Piața Unirii 2 for night lines, the line could show twice with the same destination. One of the two had the times for the other direction.':
    'Reparat: la stațiile unde o linie începe și se și termină, cum e Piața Unirii 2 pentru liniile de noapte, linia putea apărea de două ori cu aceeași destinație. Una dintre cele două avea orele pentru sensul opus.',
  'The wheelchair sign now shows as soon as an accessible vehicle appears. Before, OpenTB worked it out from arrival times, so some vehicles had no sign at first.':
    'Semnul pentru scaun rulant apare acum odată cu vehiculul accesibil. Înainte, OpenTB îl deducea din orele de sosire, așa că la unele vehicule semnul lipsea la început.',
  'The AC and heating tab’s address now ends in /report. Old links still work.':
    'Adresa filei pentru AC și încălzire se termină acum în /report. Linkurile vechi merg în continuare.',
  'When info.stb is slow to accept a connection, OpenTB now waits longer for it, so live vehicles drop out less often.':
    'Când info.stb acceptă greu o conexiune, OpenTB îl așteaptă acum mai mult, așa că vehiculele în timp real dispar mai rar de pe hartă.',
  'Live vehicles were missing from the map most of the time, because info.stb refused most of OpenTB’s requests. They show again now.':
    'Vehiculele în timp real lipseau de pe hartă de cele mai multe ori, pentru că info.stb refuza majoritatea cererilor OpenTB. Acum apar din nou.',
  'In the Android app, OpenTB can remember how you buy SMS tickets. Hold Send or Messages app, tick “Remember this option”, then tap the option. After that, a tap on a code does it straight away. To be asked again, tap “Ask me first each time” in Buy by SMS.':
    'În aplicația Android, OpenTB poate ține minte cum cumperi biletele prin SMS. Ține apăsat pe Trimite sau pe Aplicația de mesaje, bifează „Ține minte această opțiune”, apoi atinge opțiunea. După aceea, OpenTB face asta imediat ce atingi un cod. Ca să fii întrebat din nou, atinge „Întreabă-mă de fiecare dată” în Cumpără prin SMS.',
  'Your SMS app opens as soon as you tap a code, with the message written. Come back here afterwards to start the timer.':
    'Aplicația de SMS se deschide imediat ce atingi un cod, cu mesajul scris. Apoi revino aici ca să pornești cronometrul.',
  'Buy with 24pay': 'Cumpără prin 24pay',
  'Top up online': 'Încărcare online',
  'STB’s own app. Buy a 90-minute journey or a pass from 24 hours to 12 months. Pupils and students get their discounts once the app confirms their status.':
    'Aplicația STB. Cumperi o călătorie de 90 de minute sau un abonament de la 24 de ore la 12 luni. Elevii și studenții primesc reducerile după ce aplicația le confirmă statutul.',
  'A payment app STB works with, selling the same journeys and passes with no commission. You don’t need a transport card: the ticket is active as soon as it’s paid, with nothing to validate on board.':
    'O aplicație de plăți cu care lucrează STB. Vinde aceleași călătorii și abonamente, fără comision. Nu ai nevoie de card de transport: biletul e activ imediat după plată și nu trebuie validat în vehicul.',
  'Top up a personal STB Activ card on STB Online. Only passes already on the card can be renewed there; a new kind of pass has to be loaded at a sales point first.':
    'Reîncarcă un card STB Activ nominal pe STB Online. Acolo poți reînnoi doar abonamentele care sunt deja pe card. Un tip nou de abonament se încarcă mai întâi la un punct de vânzare.',
  'Open STB Online': 'Deschide STB Online',
  'Tickets are sold by STB and its partners. OpenTB only points you to them and never handles payments.':
    'STB și partenerii lui vând biletele. OpenTB doar te trimite la ei și nu se ocupă de nicio plată.',
  'All payment methods on stb.ro': 'Toate modurile de plată pe stb.ro',
  'Send the code by SMS to {number} before you board. The ticket is valid from the moment the confirmation SMS arrives.':
    'Trimite codul prin SMS la {number} înainte să urci. Biletul e valabil din momentul în care primești SMS-ul de confirmare.',
  'Tap a code: your SMS app opens with the message written, ready to send. Come back here afterwards to start the timer.':
    'Atinge un cod: se deschide aplicația de SMS cu mesajul scris, gata de trimis. Apoi revino aici ca să pornești cronometrul.',
  'Tap a code: OpenTB asks you first, then sends it from your phone and starts the timer. It never reads your messages.':
    'Atinge un cod: OpenTB te întreabă întâi, apoi trimite SMS-ul de pe telefon și pornește cronometrul. Nu îți citește niciodată mesajele.',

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
    'De obicei vine într-un minut. Când ajunge, atinge butonul de mai jos. Cronometrul numără din momentul în care ai mers să trimiți SMS-ul.',
  'It arrived': 'A ajuns',
  'It didn’t come': 'Nu a venit',
  'Did STB’s confirmation SMS arrive?': 'Ai primit SMS-ul de confirmare de la STB?',
  'OpenTB doesn’t read your messages. Tell it, and it shows how long the ticket is valid.':
    'OpenTB nu îți citește mesajele. Spune-i tu, iar OpenTB îți arată cât timp mai e valabil biletul.',
  'Yes, start the timer': 'Da, pornește cronometrul',
  'Not yet': 'Încă nu',
  'I didn’t send it': 'Nu l-am trimis',
  'Sent. Now confirm it': 'Trimis. Acum confirmă',
  'Now confirm it': 'Acum confirmă',
  'STB replies asking you to confirm. Send {text} once its SMS arrives; the pass starts with that.':
    'STB îți răspunde și îți cere confirmarea. După ce primești SMS-ul, trimite {text}. Abonamentul începe din acel moment.',
  'Send {text}': 'Trimite {text}',
  'Write {text}': 'Scrie {text}',
  'The phone has no mobile signal right now.': 'Telefonul nu are semnal acum.',
  'The phone’s mobile network is off (airplane mode?).': 'Rețeaua mobilă a telefonului e oprită (modul avion?).',
  'Android blocked messages to {number}. Allow them when it asks, or use the SMS app.':
    'Android a blocat mesajele către {number}. Permite-le când te întreabă sau folosește aplicația de SMS.',
  'This device can’t send SMS.': 'Acest dispozitiv nu poate trimite SMS.',
  'Android couldn’t send it, so it never reached STB and no ticket was bought.':
    'Android nu a putut trimite SMS-ul. Deci nu a ajuns la STB și nu ai cumpărat niciun bilet.',
  'Counted from {time}, when your SMS reached STB.': 'Numărat de la {time}, când SMS-ul tău a ajuns la STB.',
  'Counted from {time}, when your phone sent the SMS.': 'Numărat de la {time}, când telefonul a trimis SMS-ul.',
  'Counted from {time}, when you went to send it.': 'Numărat de la {time}, când ai mers să trimiți SMS-ul.',
  'The real ticket may last a little longer, never less.': 'Biletul real poate ține puțin mai mult, niciodată mai puțin.',
  'Expired at {time}': 'A expirat la {time}',
  'Valid until {time}': 'Valabil până la {time}',
  'Time in STB’s SMS': 'Ora din SMS-ul STB',
  'Done': 'Gata',
  'Set the time from STB’s SMS': 'Pune ora din SMS-ul STB',
  'Remove': 'Șterge',
  'Android didn’t let OpenTB send SMS, so your SMS app opened instead. To let OpenTB send them: Settings › Apps › OpenTB › ⋮ › Allow restricted settings (on Android 15 and newer), then Permissions › SMS › Allow.':
    'Android nu i-a permis lui OpenTB să trimită SMS, așa că s-a deschis aplicația de SMS. Ca OpenTB să poată trimite SMS-uri: Setări › Aplicații › OpenTB › ⋮ › Permite setările restricționate (pe Android 15 și mai nou), apoi Permisiuni › SMS › Permite.',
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
    'Prețul apare pe factura de telefon sau se scade din creditul cartelei. SMS-ul în sine costă {price} EUR + TVA în Orange, Vodafone și Telekom. În Digi e gratuit.',
  'Get it on {store}': 'Descarcă din {store}',

  // --- Paying on board (OnBoardGuide)
  'Buy your ticket on board': 'Cumpără bilet din vehicul',
  'How to use the yellow and orange machines, step by step': 'Cum folosești taxatoarele galbene și portocalii, pas cu pas',
  'Pay on board': 'Plata în vehicul',
  'Buses, trams and trolleybuses have one of these machines next to the doors. Only the yellow one takes bank cards.':
    'Autobuzele, tramvaiele și troleibuzele au lângă uși unul dintre aceste taxatoare. Doar cel galben primește carduri bancare.',
  'Yellow machine': 'Taxatorul galben',
  'Bank card, phone, watch or STB card': 'Card bancar, telefon, ceas sau card STB',
  'Hold your card or phone flat on the card symbol.': 'Ține cardul sau telefonul lipit de simbolul cardului.',
  'Wait for the green screen: “Călătorie plăcută!”. You have paid for one journey ({price}).':
    'Așteaptă ecranul verde: „Călătorie plăcută!”. Ai plătit o călătorie ({price}).',
  'It is valid 90 minutes on every bus, tram and trolleybus. Keep the same card or phone on you: the inspector checks that one.':
    'E valabilă 90 de minute în toate autobuzele, tramvaiele și troleibuzele. Păstrează la tine același card sau telefon: controlorul îl verifică pe acela.',
  'Paying for someone else? Press +, then hold your card on it again. Once for each person.':
    'Plătești și pentru altcineva? Apasă +, apoi ține din nou cardul lipit. Câte o dată pentru fiecare persoană.',
  'Red screen? The payment did not go through. Try again with another card or your phone.':
    'Ecran roșu? Plata nu a trecut. Încearcă din nou cu alt card sau cu telefonul.',
  'Orange machine': 'Taxatorul portocaliu',
  'STB card only, no bank cards': 'Doar card STB, fără carduri bancare',
  'Hold your STB card flat under the screen, just above the round reader, not on it. Held like this, it is read at the first try.':
    'Ține cardul STB drept sub ecran, chiar deasupra cititorului rotund, nu pe el. Ținut așa, e citit din prima.',
  'Wait for the beep, the green light and “Călătorie plăcută!”.': 'Așteaptă semnalul sonor, lumina verde și mesajul „Călătorie plăcută!”.',
  'Travelling with others? Press 2, then hold your card just above the reader again. Once for each person.':
    'Călătorești cu alții? Apasă 2, apoi ține din nou cardul chiar deasupra cititorului. Câte o dată pentru fiecare persoană.',
  'To see what is left on your card, press 1, then hold your card just above the reader.':
    'Ca să vezi ce ți-a rămas pe card, apasă 1, apoi ține cardul chiar deasupra cititorului.',
  'No STB card? Pay with your bank card or phone on the yellow machine.':
    'N-ai card STB? Plătește cu cardul bancar sau cu telefonul la taxatorul galben.',
  'Which machine do you see on board?': 'Ce taxator vezi în vehicul?',
  'Red screen with a long beep, saying “Repetați validarea la același validator”? The card was not read fully. Hold it again on the same machine, not another one, until it shows “Card deja validat”: then you have paid. Other red messages (card expired, transaction refused) mean a problem with the card: pay on the yellow machine instead.':
    'Ecran roșu, cu un bip lung și mesajul „Repetați validarea la același validator”? Cardul nu a fost citit complet. Ține-l din nou pe același taxator, nu pe altul, până apare „Card deja validat”. Atunci ai plătit. Alte mesaje roșii (card expirat, tranzacție refuzată) arată o problemă cu cardul. În acest caz, plătește la taxatorul galben.',
  'If you need it': 'Dacă ai nevoie',
  'Drawings by OpenTB, based on STB’s instructions.': 'Desene OpenTB, după instrucțiunile STB.',
  'STB’s own instructions': 'Instrucțiunile STB',

  // --- Map settings
  'Animate stop groups': 'Animează grupurile de stații',
  'Other stops while one is open': 'Alte stații când una e deschisă',
  'With a stop open, the map shows only it until you zoom in to this level. The higher the number, the more you zoom in to see the rest.': 'Când o stație e deschisă, harta arată doar stația aceea până mărești la acest nivel. Cu cât numărul e mai mare, cu atât mărești mai mult ca să vezi restul.',
  'Never': 'Niciodată',
  'The green circles fly apart as you zoom in and together as you zoom out. Turn off for the smoothest zooming on slower phones.':
    'Cercurile verzi se despart când mărești harta și se adună când o micșorezi. Oprește opțiunea pentru un zoom mai fluid pe telefoanele mai lente.',

  // --- Weather strip on the map
  'Weather hours': 'Ore de vreme',
  'How many hours ahead the weather on the map shows, starting with the current one. 0 hides it.':
    'Câte ore de vreme arată harta, începând cu ora de acum. Cu 0, vremea nu apare.',
  'Off': 'Oprit',
  'Only {n} fit on this screen at once: slide the weather on the map to see the rest.':
    'Pe acest ecran încap doar {n:de} ore deodată. Glisează vremea de pe hartă ca să le vezi pe celelalte.',
  'Scroll through the weather hours': 'Derulează orele de vreme',
  'The screen space does not allow any hours here, so the weather is hidden.':
    'Nu e loc pe ecran pentru nicio oră, așa că vremea e ascunsă.',
  '{n} h': '{n} h',
  'Weather in Bucharest: {summary}. Forecast by Open-Meteo. Opens your weather app':
    'Vremea în București: {summary}. Prognoză de la Open-Meteo. Deschide aplicația de vreme',
  'Forecast by Open-Meteo · tap to open your weather app': 'Prognoză de la Open-Meteo · atinge ca să deschizi aplicația de vreme',
  'Weather in Bucharest: {summary}. Forecast by Open-Meteo. Opens a forecast page':
    'Vremea în București: {summary}. Prognoză de la Open-Meteo. Deschide o pagină cu prognoza',
  'Forecast by Open-Meteo · tap for a forecast page': 'Prognoză de la Open-Meteo · atinge ca să deschizi o pagină cu prognoza',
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
    'Primești o notificare când o linie din stațiile tale favorite e blocată sau deviată. Primești alta când circulă din nou normal. Cu Doar probleme, nu o primești pe a doua.',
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
    'Primești o notificare când una dintre liniile tale sau o linie din stațiile tale favorite e blocată sau deviată. Primești alta când circulă din nou normal. Cu Doar probleme, nu o primești pe a doua.',
  'Each line': 'Fiecare linie',
  '{n} followed lines, each with its own settings': '{n:de} linii urmărite, fiecare cu setările ei',
  'Tap the bell on a line in the Lines tab to follow it here.': 'Atinge clopoțelul unei linii, în fila Linii, ca s-o urmărești aici.',
  'Open Lines': 'Deschide Linii',
  'Unfollow': 'Nu mai urmări',
  'Line {id}': 'Linia {id}',
  'Notify me about line {line}': 'Anunță-mă despre linia {line}',
  'Stop notifications for line {line}': 'Oprește notificările pentru linia {line}',
  '{n} favourite stops, each with its own settings': '{n:de} stații favorite, fiecare cu setările ei',
  'Star a stop on the map to choose its notifications here.':
    'Atinge steaua unei stații pe hartă ca să-i alegi notificările aici.',
  'Send a test': 'Trimite un test',
  'Sending… (up to 15 s)': 'Se trimite… (până la 15 s)',
  'The test was sent to the app and should show up in a few seconds. If you can’t see it, check that notifications for OpenTB are allowed in your phone’s settings and Do Not Disturb is off.':
    'Testul a fost trimis aplicației și ar trebui să apară în câteva secunde. Dacă nu-l vezi, verifică în setările telefonului că notificările pentru OpenTB sunt permise și că modul Nu deranja e oprit.',
  'Notifications are blocked for OpenTB. Allow them in your phone’s settings, under Apps › OpenTB › Notifications.':
    'Notificările sunt blocate pentru OpenTB. Permite-le din setările telefonului, la Aplicații › OpenTB › Notificări.',
  'Your browser received the test and created the notification. If you can’t see it, your system is hiding it: check that notifications for your browser are allowed in your system settings and Do Not Disturb is off.':
    'Browserul a primit testul și a creat notificarea. Dacă n-o vezi, sistemul o ascunde. Verifică în setările sistemului că notificările pentru browser sunt permise și că modul Nu deranja e oprit.',
  'Your browser received the test but didn’t keep the notification. Notifications are probably paused in the browser: in Firefox, open Settings, search for “notifications” and make sure they aren’t paused, or restart Firefox.':
    'Browserul a primit testul, dar nu a păstrat notificarea. Probabil notificările sunt puse pe pauză în browser. În Firefox, deschide Setările, caută „notificări” și verifică să nu fie pe pauză. Altfel, repornește Firefox.',
  'Your browser received the test but refused to show it: {error}': 'Browserul a primit testul, dar a refuzat să-l afișeze: {error}',
  'The server sent the test, but it never reached this browser. Press the button below to give this browser a fresh notification address and test again.':
    'Serverul a trimis testul, dar testul n-a ajuns în acest browser. Atinge butonul de mai jos: browserul primește o adresă nouă de notificare și testul pornește din nou.',
  'Reset notifications and try again': 'Resetează notificările și încearcă din nou',
  'Notifications are blocked for OpenTB. Allow them in your browser or phone settings.':
    'Notificările sunt blocate pentru OpenTB. Permite-le din setările browserului sau ale telefonului.',
  'This browser cannot show notifications.': 'Acest browser nu poate afișa notificări.',
  'Could not turn notifications on. Try again in a moment.':
    'Notificările nu s-au putut porni. Încearcă din nou peste puțin timp.',
  'No account. To reach you when the app is closed, our server keeps only an anonymous push address and these choices, and forgets them when you turn notifications off. On iPhone, add OpenTB to your Home Screen first.':
    'Fără cont. Ca să ajungă la tine și cu aplicația închisă, serverul păstrează doar o adresă anonimă de notificare și aceste alegeri. Când oprești notificările, serverul le șterge. Pe iPhone, adaugă mai întâi OpenTB pe ecranul principal.',
};

const DICT: Record<Lang, Record<string, string>> = { en: {}, ro: RO };

// Romanian puts "de" between a count and its noun once the count ends
// above nineteen: 3 stații, 27 de stații, 101 stații, 120 de stații; 0 stații.
function needsDe(n: number): boolean {
  const last = Math.abs(Math.trunc(n)) % 100;
  return n !== 0 && (last === 0 || last > 19);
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

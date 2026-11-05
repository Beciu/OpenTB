# Vehicle sprites: where each one comes from

The sprites are filed by origin. The folder is only part of the URL: the app
looks sprites up by file name, so a name must stay unique across both folders
(the build fails on a duplicate). See the README section "Vehicle sprites" for
the naming rule.

- `stb/`: pictograms made by STB (Societatea de Transport București), taken
  from the vehicle strip in the footer of stb.ro
  (`https://www.stb.ro/I,tomtom-marquee/`), plus one repainted from an STB
  drawing. OpenTB uses them with credit, as STB asked in its reply
  no. 14310 of 26 May 2026. They belong to STB.
- `opentb/`: drawn for OpenTB.

Checked on 23 September 2026 against the 13 images stb.ro serves today and the
121 historical ones in the Wayback Machine (`web.archive.org`, 2024), by file
hash, decoded pixels and outline.

## stb/: STB's pictograms

| File | STB original | Match |
| --- | --- | --- |
| astra-imperio-metropolitan.gif | Astra+GT8_STB_V.gif | identical file |
| bucur-lf.gif | BLF-2-3A6-411_STB_V.gif | identical file |
| bucur-lf-401.gif | BLF-2-3A6-1.gif (archived, 2024) | identical file |
| ikarus-astra-415t.gif | Ikarus_415T_STB_V.gif (archived, 2024) | identical file |
| irisbus-citelis.gif | Irisbus-12.gif | identical file |
| m-benz-citaro-euro-3.gif | 4661.gif (archived, 2024) | identical file |
| m-benz-citaro-euro-4.gif | 4661.gif (archived, 2024) | identical file |
| m-benz-citaro-hibrid.gif | O530-D1-1-STB_V.gif | identical file |
| otokar-kent-10m.gif | Otokar+C10.gif | identical file |
| otokar-kent-12m.gif | Otokar+C12.gif | identical file |
| otokar-kent-18m.gif | Otokar+C18.gif | identical file |
| solaris-trollino-12m.gif | Trollino+12.gif | identical file |
| tatra-t4r.gif | T4-3_STB_V.gif (archived, 2024) | identical file |
| zte-granton-12m.gif | Granton-12.gif | identical file |
| yutong-u12.gif | Trollino+12.gif | same drawing, repainted in Yutong colours for OpenTB |
| tram.gif | V3A-84.gif (archived, 2024) | identical file; trams with no known model, in place of OpenTB's red and beige tram.png (5 Nov 2026) |
| bus.gif | DAC_112UDM.87.gif (archived, 2024) | identical file; buses with no known model, in place of OpenTB's bus.png |
| trolleybus.gif | Roman_112E.444A_r.gif (archived, 2024) | identical file; trolleybuses with no known model, in place of OpenTB's trolleybus.png |

## opentb/: drawn for OpenTB

None of these is a file stb.ro serves now or has served in the archive. Long
trams share most of their outline with each other, so some sit close to STB's
old V2A/V3A drawings (up to 97% for bucur-1-v2a-t and v3a-93-ch-ppc); they were drawn
by the project author.

| File | Used for |
| --- | --- |
| v3a-93.png, v3a-93m.png, v3a-93m-2000.png, v3a-93-ppc-pafs.png | V3A-93 family (one drawing, four model names) |
| v3a-93-ppc.png, v3a-2010-ppc-ca.png | green V3A-93 PPC (one drawing, two model names) |
| v3a-93m-epc.png, v3a-93m-epc-ca.png | V3A-93M EPC (one drawing, two model names) |
| v3a-2s-93.png | V3A-2S-93 |
| v3a-93-ch-ppc.png | green V3A-93 CH PPC |
| bucur-1-v2a-t.png | blue Bucur 1 (V2A-T) |

Adding a sprite: put it in `stb/` if it is STB's art (even repainted) and add a
row above with the original file name, otherwise put it in `opentb/`.

## ../metro/: the metro trains

`frontend/public/metro/m1.png` … `m6.png`: a six-car Bombardier metro
train in each line's colours, drawn by hand for OpenTB. They are kept
outside this folder on purpose (see the README, "Vehicle sprites").

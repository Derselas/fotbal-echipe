# ⚽ Fotbal echipe

Aplicație web pentru fotbalul de duminică cu prietenii: ții lotul de jucători cu note, bifezi cine vine și aplicația **formează două echipe echilibrate**, cu tactică, portari, teren vizual și mesaj gata de trimis pe WhatsApp.

- Fără server propriu: totul rulează în browser, datele stau în **Firebase Firestore** (sincronizate live între telefoane), cu copie locală în browser.
- Mai multe grupuri (fiecare cu cod, parolă și link de invitație): `?grup=codul-grupului`.
- Temă Light / Dark.

## Cum se folosește

1. Intri în grup (cod + parolă) sau creezi un grup nou.
2. **Lot**: adaugi jucători și le dai note (atac, apărare, putere, viteză, dribling, pase).
3. **Meci**: alegi formatul (5v5 … 12v12), bifezi cine vine, alegi portarii și tactica.
4. **Generează echipe**: aplicația încearcă 2.500 de variante și o păstrează pe cea mai echilibrată. Doi cei mai buni jucători nu ajung în aceeași echipă.
5. **Echipe**: poți face schimburi manuale, amesteca rotația la poartă și copia totul pentru WhatsApp.

## Rulare locală

Aplicația folosește module JavaScript, deci **nu merge deschisă prin dublu-click pe `index.html`** (browserul blochează modulele de pe `file://`). Pornește un server local:

```bash
npm start
```

Apoi deschide <http://localhost:8000>. (`npm start` rulează `python3 -m http.server 8000`; nu are nevoie de nicio instalare.)

Pentru publicare merge orice găzduire statică, de exemplu GitHub Pages: se urcă tot folderul, fără pas de build.

## Configurare Firebase (pentru propriul tău proiect)

1. În [Firebase Console](https://console.firebase.google.com) creează un proiect și adaugă o aplicație **Web**.
2. Activează **Firestore Database** (mod producție).
3. Copiază obiectul `firebaseConfig` primit și înlocuiește-l în `js/app.js` (secțiunea 1, la început).
4. Colecția folosită este `fotbal_app`. Grupul principal e documentul `main_state`, grupurile create din aplicație sunt `group_<cod>`. Se creează singure.
5. Publică regulile de securitate: vezi mai jos.

> Cheia `apiKey` din `firebaseConfig` este publică prin design la Firebase (nu e un secret). Protecția reală a datelor o dau **regulile Firestore**.

### Reguli Firestore

Repo-ul conține o propunere în [`firestore.rules`](firestore.rules). **Nu se publică automat.** Pași:

1. Firebase Console → Firestore Database → fila **Rules**.
2. Verifică regulile curente. Dacă vezi `allow read, write: if true;` (sau o dată limită care a expirat), baza de date e deschisă oricui.
3. Lipește conținutul din `firestore.rules`, apasă **Rules Playground** și testează: citire document, creare grup, modificare, ștergere (trebuie refuzată).
4. Abia apoi **Publish**. Verifică imediat în aplicație că intri în grup, adaugi un jucător și generezi echipe.

## Cum se sincronizează datele

Când doi oameni editează în același timp, nu se mai suprascriu între ei:

- Fiecare salvare este o **tranzacție** Firestore: citește starea curentă din cloud, aplică peste ea **doar ce ai schimbat tu** și scrie rezultatul.
- Listele (jucători, prezenți, portari) se îmbină jucător cu jucător: dacă tu editezi un jucător și altcineva adaugă altul, rămân amândouă.
- Dacă editați **același** jucător simultan, câștigă ultima salvare.
- Fără internet, modificările rămân în browser și se retrimit automat când revine conexiunea, cât timp pagina rămâne deschisă (insigna arată „Local (Offline)”).
- Logica de îmbinare e în `js/merge.js` și are teste.

## Teste

Necesită doar Node.js 20+ (fără pachete de instalat):

```bash
npm test
```

Testele acoperă algoritmul de echilibrare a echipelor (`js/engine.js`) și îmbinarea modificărilor (`js/merge.js`).

## Structura proiectului

| Fișier | Rol |
|---|---|
| `index.html` | Structura paginii (ecran login, taburi, ferestre) |
| `style.css` | Tot stilul (teme Light/Dark) |
| `js/app.js` | Interfața, autentificarea pe grup, sincronizarea cu Firebase |
| `js/engine.js` | Calculul notelor și algoritmul de echipe (fără DOM/Firebase, testabil) |
| `js/merge.js` | Îmbinarea modificărilor concurente (fără DOM/Firebase, testabil) |
| `tests/` | Teste automate (`node --test`) |
| `firestore.rules` | Propunere de reguli Firestore |

## Securitate: limite cunoscute

Aplicația este gândită pentru un grup de prieteni, nu pentru date sensibile.

- **Parola grupului nu protejează cu adevărat datele.** Se verifică în browser, iar hash-ul ei (`passHash`) stă în același document cu lotul. Cine cunoaște codul grupului și cheia Firebase (publică) poate citi documentul direct.
- Regulile din `firestore.rules` limitează *ce* se poate scrie (structură, fără ștergere, `passHash` neschimbabil), dar nu pot distinge utilizatorii, pentru că nu există autentificare reală.
- Pentru protecție adevărată e nevoie de **Firebase Authentication** și reguli bazate pe utilizator. Este un pas viitor.
- Nu pune în aplicație date personale sau medicale.

# UI5 Barcode Scanner Test App

Test the accuracy of SAPUI5's barcode scanning API (`sap.ndc.BarcodeScanner`) when scanning barcodes that are physically close to each other.

## Features

- **Live barcode scanning** via device camera using `sap.ndc.BarcodeScanner`
- **Scan log** showing barcode value, format, timestamp, and duplicate detection
- **Test barcode generator** with configurable spacing (tight/medium/wide) to test close-barcode accuracy
- **Multiple barcode formats**: Code128, EAN-13, QR codes
- **Stats dashboard**: total scans, duplicate count, format variety
- Mobile-friendly layout using SAP Horizon theme

## Tech Stack

- **SAPUI5 1.120.30** (LTS) loaded via CDN
- **JsBarcode** for generating Code128 and EAN-13 test barcodes
- **qrcode.js** for generating QR code test targets

## How to Run

Serve the project folder with any static HTTP server:

```bash
# Python
python3 -m http.server 8080

# Node.js (npx)
npx serve .

# UI5 Tooling
npx @ui5/cli serve
```

Then open http://localhost:8080 in a browser.

**Important**: Barcode scanning requires:
- **HTTPS** (or localhost) — camera access is blocked on plain HTTP
- A device with a **camera** (phone/tablet recommended)
- Browser permission to access the camera

## Usage

1. Open the app on a phone or tablet
2. Scroll down to the "Test Barcodes" section — you'll see generated barcodes at various spacings
3. Display the test barcodes on a second screen (or print them)
4. Tap **Scan Barcode** and point the camera at the barcodes
5. Check the scan log to see which barcode was detected
6. Adjust spacing (tight/medium/wide) to test close-barcode accuracy
7. Use **Clear** to reset the log between test runs

## Project Structure

```
├── index.html              # Entry point, loads SAPUI5 + libs
├── Component.js            # UI5 Component with data model
├── manifest.json           # App descriptor
├── controller/
│   └── Main.controller.js  # Scanning logic + barcode generation
├── view/
│   └── Main.view.xml       # UI layout
├── css/
│   └── style.css           # Custom styles
└── README.md
```

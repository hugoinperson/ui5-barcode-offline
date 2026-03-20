sap.ui.define([
	"sap/ui/core/mvc/Controller",
	"sap/m/MessageToast",
	"sap/m/MessageBox",
	"sap/ndc/BarcodeScanner"
], function (Controller, MessageToast, MessageBox, BarcodeScanner) {
	"use strict";

	return Controller.extend("barcode.test.controller.Main", {

		onInit: function () {
			this._scanIndex = 0;
			this._bViewReady = false;
			this._pendingScannerAvailable = null;
			this._db = null;
			this._dbReady = false;
			this._storageType = "none";

			// Open IndexedDB and load persisted scans
			this._openDatabase();

			// Online/offline status
			this._updateOnlineStatus();
			window.addEventListener("online", this._updateOnlineStatus.bind(this));
			window.addEventListener("offline", this._updateOnlineStatus.bind(this));

			// Configure BarcodeScanner for multi-scan mode
			this._applyBarcodeConfig();

			// Check scanner availability
			var oStatusModel = BarcodeScanner.getStatusModel();
			oStatusModel.attachPropertyChange(function () {
				this._updateScannerStatus(oStatusModel.getProperty("/available"));
			}.bind(this));

			this._pendingScannerAvailable = oStatusModel.getProperty("/available");

			// Generate test barcodes after view is rendered
			var oDelegate = {
				onAfterRendering: function () {
					this._bViewReady = true;
					if (this._pendingScannerAvailable !== null) {
						this._updateScannerStatus(this._pendingScannerAvailable);
						this._pendingScannerAvailable = null;
					}
					setTimeout(this._generateTestBarcodes.bind(this), 300);
					this.getView().removeEventDelegate(oDelegate);
				}.bind(this)
			};
			this.getView().addEventDelegate(oDelegate);
		},

		onExit: function () {
			window.removeEventListener("online", this._updateOnlineStatus.bind(this));
			window.removeEventListener("offline", this._updateOnlineStatus.bind(this));
		},

		// ---- Online/Offline Status ----

		_updateOnlineStatus: function () {
			var oModel = this.getView ? this.getView().getModel() : null;
			if (!oModel) {
				return;
			}
			oModel.setProperty("/isOnline", navigator.onLine);
		},

		// ---- IndexedDB Persistence ----

		_openDatabase: function () {
			var that = this;

			if (!window.indexedDB) {
				this._storageType = "localStorage";
				this._loadFromLocalStorage();
				return;
			}

			var oRequest = indexedDB.open("BarcodeScansDB", 1);

			oRequest.onupgradeneeded = function (oEvent) {
				var db = oEvent.target.result;
				if (!db.objectStoreNames.contains("scans")) {
					db.createObjectStore("scans", { keyPath: "index" });
				}
			};

			oRequest.onsuccess = function (oEvent) {
				that._db = oEvent.target.result;
				that._dbReady = true;
				that._storageType = "IndexedDB";
				that._loadFromIndexedDB();
			};

			oRequest.onerror = function () {
				that._storageType = "localStorage";
				that._loadFromLocalStorage();
			};
		},

		_loadFromIndexedDB: function () {
			var that = this;
			var oTx = this._db.transaction("scans", "readonly");
			var oStore = oTx.objectStore("scans");
			var oRequest = oStore.getAll();

			oRequest.onsuccess = function (oEvent) {
				var aScans = oEvent.target.result || [];
				that._restoreScans(aScans);
			};

			oRequest.onerror = function () {
				that._loadFromLocalStorage();
			};
		},

		_loadFromLocalStorage: function () {
			try {
				var sData = localStorage.getItem("BarcodeScansDB_scans");
				if (sData) {
					var aScans = JSON.parse(sData);
					this._restoreScans(aScans);
				} else {
					this._updateStorageStatus(0);
				}
			} catch (e) {
				this._updateStorageStatus(0);
			}
		},

		_restoreScans: function (aScans) {
			if (!aScans.length) {
				this._updateStorageStatus(0);
				return;
			}

			// Sort by index ascending
			aScans.sort(function (a, b) { return a.index - b.index; });

			var oModel = this.getView().getModel();
			var iDuplicateCount = 0;
			var oFormats = {};

			aScans.forEach(function (s) {
				if (s.isDuplicate) { iDuplicateCount++; }
				oFormats[s.format] = true;
			});

			// Set the scan index to the highest existing index
			this._scanIndex = aScans[aScans.length - 1].index;

			oModel.setProperty("/scans", aScans);
			oModel.setProperty("/scanCount", aScans.length);
			oModel.setProperty("/duplicateCount", iDuplicateCount);
			oModel.setProperty("/formatCount", Object.keys(oFormats).length);
			oModel.setProperty("/lastScan", aScans[aScans.length - 1].value);

			// Update last scan strip
			var oLastScan = aScans[aScans.length - 1];
			var oStrip = this.byId("lastScanStrip");
			if (oStrip) {
				oStrip.setText("Last scan: " + oLastScan.value + " (" + oLastScan.format + ")");
				oStrip.setType(oLastScan.isDuplicate ? "Warning" : "Success");
			}

			this._updateStorageStatus(aScans.length);
		},

		_persistScan: function (oScanEntry) {
			if (this._db && this._dbReady) {
				var that = this;
				var oTx = this._db.transaction("scans", "readwrite");
				var oStore = oTx.objectStore("scans");
				oStore.put(oScanEntry);
				oTx.oncomplete = function () {
					var oModel = that.getView().getModel();
					var iCount = oModel.getProperty("/scans").length;
					that._updateStorageStatus(iCount);
				};
			}

			// Always mirror to localStorage as fallback
			this._saveAllToLocalStorage();
		},

		_clearStorage: function () {
			// Clear IndexedDB
			if (this._db && this._dbReady) {
				var oTx = this._db.transaction("scans", "readwrite");
				var oStore = oTx.objectStore("scans");
				oStore.clear();
			}

			// Clear localStorage fallback
			try {
				localStorage.removeItem("BarcodeScansDB_scans");
			} catch (e) { /* ignore */ }

			this._updateStorageStatus(0);
		},

		_saveAllToLocalStorage: function () {
			try {
				var oModel = this.getView().getModel();
				var aScans = oModel.getProperty("/scans");
				localStorage.setItem("BarcodeScansDB_scans", JSON.stringify(aScans));
			} catch (e) { /* quota exceeded or not available */ }
		},

		_updateStorageStatus: function (iCount) {
			var oModel = this.getView ? this.getView().getModel() : null;
			if (!oModel) {
				return;
			}
			oModel.setProperty("/storedCount", iCount);
			oModel.setProperty("/storageType", this._storageType);
		},

		// ---- BarcodeScanner Configuration ----

		_applyBarcodeConfig: function () {
			var oModel = this.getView ? this.getView().getModel() : null;
			var oConfig;

			if (oModel) {
				oConfig = oModel.getProperty("/config");
			} else {
				// Default config used during onInit before view is ready
				oConfig = {
					multiScanEnabled: true,
					showPauseButton: true,
					pauseIfHasResult: false,
					stopIfOnlyHasOneResult: false,
					frameRate: 15,
					zoom: 1
				};
			}

			try {
				BarcodeScanner.setConfig({
					multiScan: {
						enabled: oConfig.multiScanEnabled,
						showPauseButton: oConfig.showPauseButton,
						pauseIfHasResult: oConfig.pauseIfHasResult,
						stopIfOnlyHasOneResult: oConfig.stopIfOnlyHasOneResult
					}
				});
			} catch (e) {
				// setConfig may not be available in all UI5 versions
				if (typeof console !== "undefined") {
					console.warn("BarcodeScanner.setConfig() failed:", e.message);
				}
			}

			this._updateScanButtonHint(oConfig);
		},

		_updateScanButtonHint: function (oConfig) {
			var oModel = this.getView ? this.getView().getModel() : null;
			if (!oModel) {
				return;
			}
			if (oConfig.multiScanEnabled) {
				oModel.setProperty("/scanButtonHint", "Multi-scan enabled \u2014 scan up to 10 barcodes per session");
			} else {
				oModel.setProperty("/scanButtonHint", "Single scan mode \u2014 one barcode per tap");
			}
		},

		onConfigChange: function () {
			// Config values are bound to model; just update the hint text
			var oModel = this.getView().getModel();
			var oConfig = oModel.getProperty("/config");
			this._updateScanButtonHint(oConfig);
		},

		onApplyConfig: function () {
			this._applyBarcodeConfig();
			MessageToast.show("Scanner config applied");
		},

		// ---- Scanner API Info ----

		onRefreshApiInfo: function () {
			var sContainerId = this._getDomId("apiInfoDisplay");
			var oEl = document.getElementById(sContainerId);

			try {
				var oInfo = BarcodeScanner.getScanAPIInfo();
				var sDisplay;
				if (typeof oInfo === "object") {
					sDisplay = JSON.stringify(oInfo, null, 2);
				} else {
					sDisplay = String(oInfo);
				}
				if (oEl) {
					oEl.textContent = sDisplay;
				}
			} catch (e) {
				if (oEl) {
					oEl.textContent = "getScanAPIInfo() error: " + e.message;
				}
			}
		},

		// ---- Scanner Status ----

		_updateScannerStatus: function (bAvailable) {
			if (!this._bViewReady) {
				this._pendingScannerAvailable = bAvailable;
				return;
			}
			var oStatus = this.byId("scannerStatus");
			if (!oStatus) {
				return;
			}
			if (bAvailable) {
				oStatus.setText("Scanner available");
				oStatus.setState("Success");
				oStatus.setIcon("sap-icon://accept");
			} else {
				oStatus.setText("Scanner not available (use HTTPS on a device with camera)");
				oStatus.setState("Warning");
				oStatus.setIcon("sap-icon://alert");
			}
			this.getView().getModel().setProperty("/scannerAvailable", bAvailable);
		},

		// ---- Scan ----

		onScanBarcode: function () {
			var that = this;
			var oModel = this.getView().getModel();
			var oConfig = oModel.getProperty("/config");

			BarcodeScanner.scan(
				function (oResult) {
					// fnSuccess: called on scan complete
					that._cleanupNumberedLabels();
					if (!oResult.cancelled) {
						if (Array.isArray(oResult)) {
							oResult.forEach(function (r) {
								that._addScanResult(r.text, r.format);
							});
						} else {
							that._addScanResult(oResult.text, oResult.format);
						}
					} else {
						MessageToast.show("Scan cancelled");
					}
				},
				function (oError) {
					// fnFail
					that._cleanupNumberedLabels();
					that._showScanError(oError.message || "Scan failed");
				},
				function (oLiveResult) {
					// fnLiveUpdate: called for each live detection in multi-scan
					if (oLiveResult && oLiveResult.newValue) {
						that._addScanResult(oLiveResult.newValue, oLiveResult.format);
					}
				},
				"Scan Barcode",      // dialogTitle (string)
				false,               // preferFrontCamera (boolean)
				oConfig.frameRate,   // frameRate (float)
				oConfig.zoom,        // zoom (float)
				false,               // keepCameraScan
				false                // disableBarcodeInputDialog
			);

			// Setup numbered labels + buttons after dialog opens
			setTimeout(function () {
				that._setupNumberedLabels();
			}, 500);
		},

		// ---- Numbered barcode labels + selection buttons ----

		_setupNumberedLabels: function () {
			var that = this;

			var oDialog = document.querySelector(".sapNdcRTCDialogOverlay");
			if (!oDialog || !oDialog.parentElement) {
				return;
			}

			this._labelDialogParent = oDialog.parentElement;
			this._lastButtonCount = -1;

			// Create the bottom button bar
			this._buttonBar = document.createElement("div");
			this._buttonBar.className = "bcNumberButtonBar";
			this._labelDialogParent.appendChild(this._buttonBar);

			// Poll for visible avatars and update numbers
			this._labelPollInterval = setInterval(function () {
				that._updateNumberedLabels();
			}, 300);
		},

		_updateNumberedLabels: function () {
			if (!this._labelDialogParent) {
				return;
			}

			var oDialogParent = this._labelDialogParent;
			var aAvatars = oDialogParent.querySelectorAll(".sapNdcRTCDialogBarcodeAvatar");
			var aVisible = [];

			aAvatars.forEach(function (el) {
				var style = window.getComputedStyle(el);
				if (style.visibility !== "hidden" && style.display !== "none") {
					aVisible.push(el);
				}
			});

			// Sort by position: top-to-bottom, then left-to-right
			aVisible.sort(function (a, b) {
				var rectA = a.getBoundingClientRect();
				var rectB = b.getBoundingClientRect();
				if (Math.abs(rectA.top - rectB.top) > 30) {
					return rectA.top - rectB.top;
				}
				return rectA.left - rectB.left;
			});

			// Remove old number labels
			var aOldLabels = oDialogParent.querySelectorAll(".bcNumberLabel");
			aOldLabels.forEach(function (el) { el.remove(); });

			// Create number labels above each visible avatar
			var parentRect = oDialogParent.getBoundingClientRect();

			aVisible.forEach(function (el, idx) {
				var num = idx + 1;
				var avatarRect = el.getBoundingClientRect();

				var oLabel = document.createElement("div");
				oLabel.className = "bcNumberLabel";
				oLabel.textContent = num;
				oLabel.style.position = "absolute";
				oLabel.style.left = (avatarRect.left - parentRect.left + avatarRect.width / 2 - 16) + "px";
				oLabel.style.top = (avatarRect.top - parentRect.top - 40) + "px";
				oLabel.style.zIndex = "1001";

				oDialogParent.appendChild(oLabel);
			});

			// Update button bar
			this._updateButtonBar(aVisible);
		},

		_updateButtonBar: function (aVisibleAvatars) {
			if (!this._buttonBar) {
				return;
			}

			var iCount = aVisibleAvatars.length;

			// Only rebuild if count changed
			if (this._lastButtonCount === iCount) {
				return;
			}
			this._lastButtonCount = iCount;

			this._buttonBar.innerHTML = "";

			if (iCount === 0) {
				this._buttonBar.style.display = "none";
				return;
			}

			this._buttonBar.style.display = "flex";

			aVisibleAvatars.forEach(function (avatarEl, idx) {
				var num = idx + 1;
				var oBtn = document.createElement("button");
				oBtn.className = "bcNumberButton";
				oBtn.textContent = num;

				var fnTriggerAvatar = function (e) {
					e.stopPropagation();
					e.preventDefault();
					try {
						if (typeof jQuery !== "undefined") {
							jQuery(avatarEl).trigger("tap");
						}
					} catch (ignore) {}
					try {
						avatarEl.dispatchEvent(new MouseEvent("click", {
							bubbles: true, cancelable: true, view: window
						}));
					} catch (ignore) {}
				};

				oBtn.addEventListener("click", fnTriggerAvatar);
				oBtn.addEventListener("touchend", fnTriggerAvatar);

				this._buttonBar.appendChild(oBtn);
			}.bind(this));
		},

		_cleanupNumberedLabels: function () {
			if (this._labelPollInterval) {
				clearInterval(this._labelPollInterval);
				this._labelPollInterval = null;
			}

			var aLabels = document.querySelectorAll(".bcNumberLabel");
			aLabels.forEach(function (el) { el.remove(); });

			if (this._buttonBar && this._buttonBar.parentNode) {
				this._buttonBar.parentNode.removeChild(this._buttonBar);
			}
			this._buttonBar = null;
			this._labelDialogParent = null;
			this._lastButtonCount = -1;
		},

		// ---- Shared scan result handling ----

		_addScanResult: function (sValue, sFormat) {
			if (!sValue) {
				return;
			}

			var oModel = this.getView().getModel();
			var aScans = oModel.getProperty("/scans");
			var iScanCount = oModel.getProperty("/scanCount");
			var iDuplicateCount = oModel.getProperty("/duplicateCount");

			this._scanIndex++;

			var bIsDuplicate = aScans.some(function (scan) {
				return scan.value === sValue;
			});

			if (bIsDuplicate) {
				iDuplicateCount++;
			}

			var oNow = new Date();
			var oScanEntry = {
				index: this._scanIndex,
				value: sValue,
				format: sFormat || "Unknown",
				timestamp: oNow.getTime(),
				timeFormatted: oNow.toLocaleTimeString() + "." + String(oNow.getMilliseconds()).padStart(3, "0"),
				isDuplicate: bIsDuplicate
			};

			aScans.push(oScanEntry);

			oModel.setProperty("/scans", aScans);
			oModel.setProperty("/scanCount", iScanCount + 1);
			oModel.setProperty("/duplicateCount", iDuplicateCount);
			oModel.setProperty("/lastScan", sValue);

			// Update format count
			var oFormats = {};
			aScans.forEach(function (s) { oFormats[s.format] = true; });
			oModel.setProperty("/formatCount", Object.keys(oFormats).length);

			// Persist to IndexedDB/localStorage
			this._persistScan(oScanEntry);

			// Update last scan strip
			var oStrip = this.byId("lastScanStrip");
			if (oStrip) {
				oStrip.setText("Last scan: " + sValue + " (" + (sFormat || "Unknown") + ")");
				oStrip.setType(bIsDuplicate ? "Warning" : "Success");
			}

			MessageToast.show("Scanned: " + sValue);
		},

		_showScanError: function (sMessage) {
			var oStrip = this.byId("lastScanStrip");
			if (oStrip) {
				oStrip.setText("Scan error: " + sMessage);
				oStrip.setType("Error");
			}

			MessageBox.error("Barcode scan failed:\n" + sMessage);
		},

		onClearScans: function () {
			var oModel = this.getView().getModel();
			MessageBox.confirm("Clear all scan results?", {
				onClose: function (sAction) {
					if (sAction === MessageBox.Action.OK) {
						oModel.setProperty("/scans", []);
						oModel.setProperty("/scanCount", 0);
						oModel.setProperty("/duplicateCount", 0);
						oModel.setProperty("/formatCount", 0);
						oModel.setProperty("/lastScan", "");
						this._scanIndex = 0;

						// Clear persisted data
						this._clearStorage();

						var oStrip = this.byId("lastScanStrip");
						if (oStrip) {
							oStrip.setText("No scans yet");
							oStrip.setType("Information");
						}

						MessageToast.show("Scan log cleared");
					}
				}.bind(this)
			});
		},

		onExportScans: function () {
			var oModel = this.getView().getModel();
			var aScans = oModel.getProperty("/scans");

			if (!aScans || aScans.length === 0) {
				MessageToast.show("No scans to export");
				return;
			}

			// Build CSV
			var aLines = ["Index,Value,Format,Timestamp,Time,IsDuplicate"];
			aScans.forEach(function (s) {
				var sValue = '"' + String(s.value).replace(/"/g, '""') + '"';
				aLines.push([
					s.index,
					sValue,
					s.format,
					s.timestamp,
					s.timeFormatted,
					s.isDuplicate
				].join(","));
			});

			var sCSV = aLines.join("\n");
			var oBlob = new Blob([sCSV], { type: "text/csv;charset=utf-8;" });
			var sFilename = "barcode-scans-" + new Date().toISOString().slice(0, 10) + ".csv";

			// Trigger download
			var oLink = document.createElement("a");
			oLink.href = URL.createObjectURL(oBlob);
			oLink.download = sFilename;
			document.body.appendChild(oLink);
			oLink.click();
			document.body.removeChild(oLink);
			URL.revokeObjectURL(oLink.href);

			MessageToast.show("Exported " + aScans.length + " scans");
		},

		// ---- Test barcode generation ----

		onSpacingChange: function () {
			this._generateTestBarcodes();
		},

		onRegenerateBarcodes: function () {
			this._generateTestBarcodes();
		},

		_getDomId: function (sLocalId) {
			return this.getView().getId() + "--" + sLocalId;
		},

		_generateTestBarcodes: function () {
			var oModel = this.getView().getModel();
			var sSpacing = oModel.getProperty("/spacing");

			var iGapPx;
			switch (sSpacing) {
				case "tight":  iGapPx = 2;  break;
				case "medium": iGapPx = 10; break;
				case "wide":   iGapPx = 25; break;
				default:       iGapPx = 10;
			}

			this._renderCode128Barcodes(iGapPx);
			this._renderEAN13Barcodes(iGapPx);
			this._renderQRCodes(iGapPx);
		},

		_renderCode128Barcodes: function (iGapPx) {
			var oContainer = document.getElementById(this._getDomId("code128Container"));
			if (!oContainer) {
				return;
			}
			oContainer.innerHTML = "";
			oContainer.style.gap = iGapPx + "px";

			var aValues = ["ABC-001", "ABC-002", "XYZ-999", "TEST-123"];

			aValues.forEach(function (sVal) {
				var oWrapper = document.createElement("div");
				oWrapper.className = "barcodeItem";

				var oSvg = document.createElement("svg");
				oSvg.id = "bc128-" + sVal;
				oWrapper.appendChild(oSvg);

				var oLabel = document.createElement("span");
				oLabel.className = "barcodeLabel";
				oLabel.textContent = sVal;
				oWrapper.appendChild(oLabel);

				oContainer.appendChild(oWrapper);

				try {
					JsBarcode("#bc128-" + sVal, sVal, {
						format: "CODE128",
						width: 2,
						height: 80,
						displayValue: false,
						margin: 0
					});
				} catch (e) {
					oSvg.textContent = "Error: " + e.message;
				}
			});
		},

		_renderEAN13Barcodes: function (iGapPx) {
			var oContainer = document.getElementById(this._getDomId("ean13Container"));
			if (!oContainer) {
				return;
			}
			oContainer.innerHTML = "";
			oContainer.style.gap = iGapPx + "px";

			var aValues = ["5901234123457", "4006381333931", "5012345678900", "8710398527844"];

			aValues.forEach(function (sVal) {
				var oWrapper = document.createElement("div");
				oWrapper.className = "barcodeItem";

				var oSvg = document.createElement("svg");
				oSvg.id = "bcean-" + sVal;
				oWrapper.appendChild(oSvg);

				var oLabel = document.createElement("span");
				oLabel.className = "barcodeLabel";
				oLabel.textContent = sVal;
				oWrapper.appendChild(oLabel);

				oContainer.appendChild(oWrapper);

				try {
					JsBarcode("#bcean-" + sVal, sVal, {
						format: "EAN13",
						width: 2,
						height: 80,
						displayValue: false,
						margin: 0
					});
				} catch (e) {
					oSvg.textContent = "Error: " + e.message;
				}
			});
		},

		_renderQRCodes: function (iGapPx) {
			var oContainer = document.getElementById(this._getDomId("qrContainer"));
			if (!oContainer) {
				return;
			}
			oContainer.innerHTML = "";
			oContainer.style.gap = iGapPx + "px";

			var aValues = ["QR-ALPHA-001", "QR-BETA-002", "QR-GAMMA-003", "QR-DELTA-004"];

			aValues.forEach(function (sVal) {
				var oWrapper = document.createElement("div");
				oWrapper.className = "barcodeItem";

				oContainer.appendChild(oWrapper);

				try {
					/* global qrcode:false */
					if (typeof qrcode !== "undefined") {
						var qr = qrcode(0, "M");
						qr.addData(sVal);
						qr.make();

						var oImg = document.createElement("div");
						oImg.innerHTML = qr.createSvgTag(2, 0);
						var oSvgEl = oImg.firstChild;
						if (oSvgEl) {
							oSvgEl.setAttribute("width", "80");
							oSvgEl.setAttribute("height", "80");
						}
						oWrapper.appendChild(oSvgEl || oImg);
					} else {
						oWrapper.innerHTML = "<span class='barcodeLabel'>QRCode lib not loaded</span>";
					}
				} catch (e) {
					oWrapper.innerHTML = "<span class='barcodeLabel'>QR Error: " + e.message + "</span>";
				}

				var oLabel = document.createElement("span");
				oLabel.className = "barcodeLabel";
				oLabel.textContent = sVal;
				oWrapper.appendChild(oLabel);
			});
		}
	});
});

sap.ui.define([
	"sap/ui/core/UIComponent",
	"sap/ui/model/json/JSONModel"
], function (UIComponent, JSONModel) {
	"use strict";

	return UIComponent.extend("barcode.test.Component", {
		metadata: {
			manifest: "json"
		},

		init: function () {
			UIComponent.prototype.init.apply(this, arguments);

			var oModel = new JSONModel({
				scans: [],
				scanCount: 0,
				duplicateCount: 0,
				formatCount: 0,
				lastScan: "",
				scannerAvailable: false,
				isOnline: navigator.onLine,
				storedCount: 0,
				storageType: "none",
				scanButtonHint: "Multi-scan enabled \u2014 scan up to 10 barcodes per session",
				spacing: "medium",
				config: {
					multiScanEnabled: true,
					showPauseButton: true,
					pauseIfHasResult: false,
					stopIfOnlyHasOneResult: false,
					frameRate: 15,
					zoom: 1
				},
				testBarcodes: [
					{ value: "1234567890", format: "CODE128", label: "Code128 #1" },
					{ value: "9876543210", format: "CODE128", label: "Code128 #2" },
					{ value: "5901234123457", format: "EAN13", label: "EAN-13 #1" },
					{ value: "4006381333931", format: "EAN13", label: "EAN-13 #2" },
					{ value: "SCAN-TEST-A", format: "CODE128", label: "Code128 #3" },
					{ value: "SCAN-TEST-B", format: "CODE128", label: "Code128 #4" }
				]
			});
			oModel.setSizeLimit(1000);
			this.setModel(oModel);
		}
	});
});

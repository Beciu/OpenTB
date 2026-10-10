// OpenTB for Android: a small shell around GeckoView (Mozilla's browser
// engine, bundled so every phone gets the same, current engine) that opens
// the OpenTB server the user picks. The UI comes from the server, so server
// updates reach the app without a new APK.
//
// One APK per processor type, because GeckoView ships native code:
//   arm64  -> arm64-v8a   (64-bit ARM, almost every phone since ~2017)
//   armv7  -> armeabi-v7a (32-bit ARM, older or cheaper phones)
//   x86_64 -> emulators only (testing), not released

plugins {
    id("com.android.application")
}

val geckoviewVersion = "157.0.20261005135250"
val shellVersion = "1.0.0"

android {
    namespace = "ro.opentb.app"
    compileSdk = 37
    compileSdkMinor = 2
    buildToolsVersion = "37.0.0"

    defaultConfig {
        applicationId = "ro.opentb.app"
        minSdk = 26
        targetSdk = 36
        versionName = shellVersion
        versionCode = 100
    }

    flavorDimensions += "abi"
    productFlavors {
        create("armv7") {
            dimension = "abi"
            versionCode = 101
            ndk { abiFilters += "armeabi-v7a" }
        }
        create("arm64") {
            dimension = "abi"
            versionCode = 102
            ndk { abiFilters += "arm64-v8a" }
        }
        create("x86_64") {
            dimension = "abi"
            versionCode = 103
            ndk { abiFilters += "x86_64" }
        }
    }

    // The release key lives outside the repo (see android/README.md).
    val ks = System.getenv("OPENTB_KEYSTORE")
    signingConfigs {
        if (ks != null) {
            create("release") {
                storeFile = file(ks)
                storePassword = System.getenv("OPENTB_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("OPENTB_KEY_ALIAS") ?: "opentb"
                keyPassword = System.getenv("OPENTB_KEY_PASSWORD") ?: System.getenv("OPENTB_KEYSTORE_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (ks != null) signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    packaging {
        jniLibs { useLegacyPackaging = true }
    }
}

dependencies {
    "armv7Implementation"("org.mozilla.geckoview:geckoview-armeabi-v7a:$geckoviewVersion")
    "arm64Implementation"("org.mozilla.geckoview:geckoview-arm64-v8a:$geckoviewVersion")
    "x86_64Implementation"("org.mozilla.geckoview:geckoview-x86_64:$geckoviewVersion")
}

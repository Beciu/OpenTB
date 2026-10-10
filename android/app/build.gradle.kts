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
// Same version as the OpenTB web app and Docker images (frontend/package.json),
// passed in by build.sh; the version code follows it (0.2.5 -> 2050 + ABI).
val shellVersion = System.getenv("OPENTB_VERSION")
    ?: Regex("\"version\"\\s*:\\s*\"([^\"]+)\"").find(rootProject.file("../frontend/package.json").takeIf { it.exists() }?.readText() ?: "")?.groupValues?.get(1)
    ?: "0.0.0"
val versionBase = shellVersion.split(".").map { it.toIntOrNull() ?: 0 }.let { v ->
    v.getOrElse(0) { 0 } * 100000 + v.getOrElse(1) { 0 } * 1000 + v.getOrElse(2) { 0 } * 10
}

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
        versionCode = versionBase
    }

    // Each APK knows which processor type it is (BuildConfig.ABI), to fetch
    // the matching file when it updates itself (Updater).
    buildFeatures { buildConfig = true }

    flavorDimensions += "abi"
    productFlavors {
        create("armv7") {
            dimension = "abi"
            versionCode = versionBase + 1
            ndk { abiFilters += "armeabi-v7a" }
            buildConfigField("String", "ABI", "\"armeabi-v7a\"")
        }
        create("arm64") {
            dimension = "abi"
            versionCode = versionBase + 2
            ndk { abiFilters += "arm64-v8a" }
            buildConfigField("String", "ABI", "\"arm64-v8a\"")
        }
        create("x86_64") {
            dimension = "abi"
            versionCode = versionBase + 3
            ndk { abiFilters += "x86_64" }
            buildConfigField("String", "ABI", "\"x86_64\"")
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
    // Checks for notifications every 15 minutes, also after a reboot.
    implementation("androidx.work:work-runtime:2.12.0")
    "armv7Implementation"("org.mozilla.geckoview:geckoview-armeabi-v7a:$geckoviewVersion")
    "arm64Implementation"("org.mozilla.geckoview:geckoview-arm64-v8a:$geckoviewVersion")
    "x86_64Implementation"("org.mozilla.geckoview:geckoview-x86_64:$geckoviewVersion")
}

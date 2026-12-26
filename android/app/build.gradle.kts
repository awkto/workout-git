plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

fun prop(name: String, default: String) = (project.findProperty(name) as String?)?.takeIf { it.isNotBlank() } ?: default

android {
    namespace = "app.workout"
    compileSdk = 34
    defaultConfig {
        // each fork needs its own id: Android only updates an app from the same id and the same signing key
        applicationId = prop("appId", "app.workout.local")
        minSdk = 26
        targetSdk = 34
        versionCode = prop("versionCode", "1").toInt()
        versionName = prop("versionName", "1.0")
        manifestPlaceholders["appLabel"] = prop("appLabel", "Workout")
    }
    sourceSets["main"].assets.srcDir("../../docs")   // the app page is the same one the website serves
    signingConfigs {
        System.getenv("ANDROID_KEYSTORE_PATH")?.takeIf { it.isNotBlank() }?.let {
            create("own") {
                storeFile = file(it)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS") ?: "workout"
                keyPassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
            }
        }
    }
    // without an own key: signed with a throwaway test key, fine to try out, but updates then need a reinstall
    buildTypes { release { signingConfig = signingConfigs.findByName("own") ?: signingConfigs.getByName("debug"); isMinifyEnabled = false } }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    lint { checkReleaseBuilds = false; abortOnError = false }
}

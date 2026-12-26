import java.net.URI
import java.net.URISyntaxException

plugins {
    id("com.android.application")
}

val evStartUrl = providers.gradleProperty("EV_START_URL")
    .orElse(providers.environmentVariable("EV_START_URL"))
    .orElse("https://ev-pa-frontend.vercel.app/")
    .get()
val evStartUri: URI = try {
    URI(evStartUrl)
} catch (error: URISyntaxException) {
    throw GradleException("EV_START_URL is invalid: ${error.message}", error)
}
val evStartHost = evStartUri.host
    ?: throw GradleException("EV_START_URL must include a valid HTTPS hostname.")
if (!evStartUri.scheme.equals("https", ignoreCase = true) ||
    evStartUri.rawUserInfo != null ||
    evStartUri.rawQuery != null ||
    evStartUri.rawFragment != null ||
    evStartUri.port !in setOf(-1, 443) ||
    (evStartUri.path.isNotEmpty() && !evStartUri.path.endsWith("/"))
) {
    throw GradleException(
        "EV_START_URL must be an HTTPS directory URL without credentials, query, fragment, or a non-standard port."
    )
}
if (evStartHost.equals("vamshi-vfx.github.io", ignoreCase = true) ||
    evStartHost.contains("jarvis-mobile-edition", ignoreCase = true)
) {
    throw GradleException("EV_START_URL cannot target a known legacy KALKI/JARVIS deployment.")
}

val evBackendUrl = providers.gradleProperty("EV_BACKEND_URL")
    .orElse(providers.environmentVariable("EV_BACKEND_URL"))
    .orElse("https://ev-pa-backend.onrender.com")
    .get()
val evBackendUri: URI = try {
    URI(evBackendUrl)
} catch (error: URISyntaxException) {
    throw GradleException("EV_BACKEND_URL is invalid: ${error.message}", error)
}
if (!evBackendUri.scheme.equals("https", ignoreCase = true) ||
    evBackendUri.host.isNullOrBlank() ||
    evBackendUri.rawUserInfo != null ||
    evBackendUri.rawQuery != null ||
    evBackendUri.rawFragment != null ||
    evBackendUri.port !in setOf(-1, 443) ||
    (evBackendUri.path.isNotEmpty() && evBackendUri.path != "/")
) {
    throw GradleException("EV_BACKEND_URL must be a valid HTTPS origin without credentials, query, fragment, or a non-standard port.")
}
if (evBackendUri.host.equals("vamshi-vfx.github.io", ignoreCase = true) ||
    evBackendUri.host.contains("jarvis-mobile-edition", ignoreCase = true)
) {
    throw GradleException("EV_BACKEND_URL cannot target a known legacy KALKI/JARVIS deployment.")
}

val releaseStoreFile = providers.environmentVariable("EV_RELEASE_STORE_FILE")
    .orElse(providers.gradleProperty("EV_RELEASE_STORE_FILE"))
    .orNull
val releaseStorePassword = providers.environmentVariable("EV_RELEASE_STORE_PASSWORD")
    .orElse(providers.gradleProperty("EV_RELEASE_STORE_PASSWORD"))
    .orNull
val releaseKeyAlias = providers.environmentVariable("EV_RELEASE_KEY_ALIAS")
    .orElse(providers.gradleProperty("EV_RELEASE_KEY_ALIAS"))
    .orNull
val releaseKeyPassword = providers.environmentVariable("EV_RELEASE_KEY_PASSWORD")
    .orElse(providers.gradleProperty("EV_RELEASE_KEY_PASSWORD"))
    .orNull
val releaseSigningValues = mapOf(
    "EV_RELEASE_STORE_FILE" to releaseStoreFile,
    "EV_RELEASE_STORE_PASSWORD" to releaseStorePassword,
    "EV_RELEASE_KEY_ALIAS" to releaseKeyAlias,
    "EV_RELEASE_KEY_PASSWORD" to releaseKeyPassword
)

val validateReleaseSigning by tasks.registering {
    doLast {
        val missingValues = releaseSigningValues
            .filterValues { it.isNullOrBlank() }
            .keys
        if (missingValues.isNotEmpty()) {
            throw GradleException(
                "Release signing is not configured. Set these environment variables or Gradle properties: " +
                    missingValues.joinToString()
            )
        }
    }
}

tasks.configureEach {
    if (name in setOf(
            "packageRelease",
            "packageReleaseBundle",
            "packageReleaseUniversalApk",
            "signReleaseBundle",
            "bundleRelease"
        )
    ) {
        dependsOn(validateReleaseSigning)
    }
    if (name == "preBuild") {
        dependsOn("syncEvBundledFrontend")
    }
}

val evUseBundledFrontendRaw = providers.gradleProperty("EV_USE_BUNDLED_FRONTEND")
    .orElse(providers.environmentVariable("EV_USE_BUNDLED_FRONTEND"))
    .orElse("false")
    .get()
    .trim()
    .lowercase()
if (evUseBundledFrontendRaw !in setOf("true", "false")) {
    throw GradleException("EV_USE_BUNDLED_FRONTEND must be either 'true' or 'false'.")
}
val evUseBundledFrontend = evUseBundledFrontendRaw == "true"
val evGeneratedFrontendAssetsDir = layout.buildDirectory.dir("generated/evFrontendAssets")

val syncEvBundledFrontend by tasks.registering(Sync::class) {
    onlyIf { evUseBundledFrontend }
    from(rootProject.file("../frontend")) {
        exclude(".*", "**/.*", "**/*.map", "**/*.bak", "**/*.tmp")
    }
    into(evGeneratedFrontendAssetsDir.map { it.dir("ev-frontend") })
}

android {
    namespace = "com.evassistant.mobile"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.evassistant.mobile"
        minSdk = 26
        targetSdk = 35
        versionCode = 10
        versionName = "0.6.2"
        buildConfigField("String", "EV_START_URL", "\"${evStartUrl.replace("\\", "\\\\").replace("\"", "\\\"")}\"")
        buildConfigField("String", "EV_BACKEND_URL", "\"${evBackendUrl.replace("\\", "\\\\").replace("\"", "\\\"")}\"")
        buildConfigField("boolean", "EV_USE_BUNDLED_FRONTEND", evUseBundledFrontend.toString())
    }

    if (evUseBundledFrontend) {
        sourceSets.getByName("main").assets.srcDir(evGeneratedFrontendAssetsDir)
    }

    signingConfigs {
        getByName("debug") {
            enableV1Signing = true
            enableV2Signing = true
            enableV3Signing = true
        }
        create("release") {
            releaseStoreFile?.let { storeFile = rootProject.file(it) }
            storePassword = releaseStorePassword
            keyAlias = releaseKeyAlias
            keyPassword = releaseKeyPassword
            enableV1Signing = true
            enableV2Signing = true
            enableV3Signing = true
        }
    }

    dependencies {
        implementation("androidx.core:core:1.15.0")
    }

    buildTypes {
        release {
            isDebuggable = false
            signingConfig = signingConfigs.getByName("release")
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    buildFeatures { buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

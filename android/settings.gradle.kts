pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
        // GeckoView, Mozilla's browser engine (the same one as Firefox).
        maven("https://maven.mozilla.org/maven2/")
    }
}

rootProject.name = "OpenTB"
include(":app")

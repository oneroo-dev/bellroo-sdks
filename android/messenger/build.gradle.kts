// SPDX-License-Identifier: MIT
plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
    id("com.vanniktech.maven.publish")
}

android {
    namespace = "com.bellroo.messenger"
    compileSdk = 34

    defaultConfig {
        minSdk = 26
        consumerProguardFiles("consumer-rules.pro")
    }

    buildFeatures {
        compose = true
    }
    composeOptions {
        kotlinCompilerExtensionVersion = "1.5.14"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

dependencies {
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
    implementation(platform("androidx.compose:compose-bom:2024.06.00"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.activity:activity-compose:1.9.0")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.8.1")
    // The Android runtime has org.json; a plain JVM test needs the same classes.
    testImplementation("org.json:json:20240303")
}

mavenPublishing {
    publishToMavenCentral(com.vanniktech.maven.publish.SonatypeHost.CENTRAL_PORTAL)
    signAllPublications()
    coordinates("com.bellroo", "messenger", "0.1.0")
    pom {
        name.set("Bellroo Messenger")
        description.set("The Bellroo Messenger and help centre for Android apps.")
        url.set("https://bellroo.com")
        licenses {
            license {
                name.set("MIT")
                url.set("https://opensource.org/licenses/MIT")
                distribution.set("repo")
            }
        }
        developers {
            developer {
                id.set("bellroo")
                name.set("Bellroo")
                url.set("https://bellroo.com")
            }
        }
        scm {
            url.set("https://github.com/oneroo-dev/bellroo-sdks")
            connection.set("scm:git:git://github.com/oneroo-dev/bellroo-sdks.git")
            developerConnection.set("scm:git:ssh://git@github.com/oneroo-dev/bellroo-sdks.git")
        }
    }
}

extensions.configure<org.gradle.plugins.signing.SigningExtension> {
    useGpgCmd()
}

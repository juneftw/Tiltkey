plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}
android {
    namespace = "app.tiltkey"
    compileSdk = 35
    defaultConfig {
        applicationId = "app.tiltkey"
        minSdk = 28
        targetSdk = 35
        versionCode = 3
        versionName = "1.2"
    }
    flavorDimensions += "device"
    productFlavors {
        create("mobile") { dimension = "device" }
        create("tv") {
            dimension = "device"
            applicationIdSuffix = ".tv"
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}
dependencies { 
    implementation("androidx.webkit:webkit:1.12.1")
    testImplementation("junit:junit:4.13.2")
 }

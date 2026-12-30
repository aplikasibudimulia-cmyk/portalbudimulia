# ProGuard / R8 optimization rules untuk eBudiMulia (Android Release)
# Mengaktifkan optimasi & obfuscation DEX agar memenuhi standar Google Play (>= 25%).

# Pertahankan stack trace yang bisa dibaca via mapping.txt di Play Console tanpa membocorkan nama file asli
-keepattributes SourceFile,LineNumberTable,*Annotation*,Signature
-renamesourcefileattribute SourceFile

# Pertahankan kelas inti aplikasi eBudiMulia (Activity, CBT Lock Plugin, DeviceAdminReceiver)
-keep class com.ebudimulia.portal.MainActivity { *; }
-keep class com.ebudimulia.portal.CbtLockTaskPlugin { *; }
-keep class com.ebudimulia.portal.CbtDeviceAdminReceiver { *; }

# Pertahankan semua WebView @JavascriptInterface
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# Pertahankan seluruh Capacitor Plugin & anotasi refleksinya
-keep @com.getcapacitor.annotation.CapacitorPlugin public class * {
    @com.getcapacitor.annotation.PermissionCallback <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
    @com.getcapacitor.annotation.Permission <methods>;
    @com.getcapacitor.PluginMethod public <methods>;
}
-keep public class * extends com.getcapacitor.Plugin { *; }
-keep class com.getcapacitor.MessageHandler { *; }

# Pertahankan Firebase Messaging & Play Core In-App Updates callback/service
-keep class com.google.firebase.messaging.** { *; }
-keep class com.google.android.play.core.** { *; }

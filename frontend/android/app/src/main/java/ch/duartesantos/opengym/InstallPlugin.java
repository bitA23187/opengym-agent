package ch.duartesantos.opengym;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.util.Arrays;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "Install")
public class InstallPlugin extends Plugin {
    private final AtomicBoolean busy = new AtomicBoolean();

    private File apk() { return new File(getContext().getCacheDir(), "opengym-update.apk"); }
    private File patch() { return new File(getContext().getCacheDir(), "opengym-update.patch"); }

    @Override
    public void load() {
        // The installer needs the file after startActivity, until the next app launch.
        apk().delete();
        patch().delete();
    }

    private boolean allowed() {
        return Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls();
    }

    @PluginMethod
    public void requestInstall(PluginCall call) {
        if (allowed()) {
            call.resolve();
            return;
        }
        Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + getContext().getPackageName()));
        try {
            startActivityForResult(call, intent, "permissionResult");
        } catch (RuntimeException e) {
            call.reject("Install permission unavailable", "permission");
        }
    }

    @ActivityCallback
    private void permissionResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (allowed()) call.resolve();
        else call.reject("Install permission denied", "permission");
    }

    @PluginMethod
    public void installApk(PluginCall call) {
        if (!busy.compareAndSet(false, true)) {
            call.reject("Update in progress");
            return;
        }
        new Thread(() -> {
            boolean delta = call.getBoolean("delta", false);
            try {
                int size = call.getInt("size", 0);
                if (delta) {
                    ApkDelta.verify(patch(), call.getString("patchHash"));
                    ApkDelta.apply(new File(getContext().getApplicationInfo().sourceDir), patch(), apk(), size);
                }
                if (size <= 0 || size > ApkDelta.MAX_SIZE || apk().length() != size) throw new IOException("Invalid APK size");
                ApkDelta.verify(apk(), call.getString("sha256"));
                checkPackage(call.getInt("code", 0));
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk());
                Intent intent = new Intent(Intent.ACTION_VIEW)
                        .setDataAndType(uri, "application/vnd.android.package-archive")
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                getContext().startActivity(intent);
                call.resolve();
            } catch (Exception e) {
                apk().delete();
                call.reject(e.getMessage(), "install", e);
            } finally {
                patch().delete();
                busy.set(false);
            }
        }, "openGym-update").start();
    }

    @SuppressWarnings("deprecation")
    private void checkPackage(int code) throws Exception {
        PackageManager pm = getContext().getPackageManager();
        PackageInfo current = pm.getPackageInfo(getContext().getPackageName(), PackageManager.GET_SIGNATURES);
        PackageInfo next = pm.getPackageArchiveInfo(apk().getAbsolutePath(), PackageManager.GET_SIGNATURES);
        if (next == null || !current.packageName.equals(next.packageName)
                || PackageInfoCompat.getLongVersionCode(next) != code
                || code <= PackageInfoCompat.getLongVersionCode(current)
                || current.signatures == null || current.signatures.length == 0
                || !Arrays.equals(current.signatures, next.signatures)) {
            throw new IOException("Incompatible APK");
        }
    }
}

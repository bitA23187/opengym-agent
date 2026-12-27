package ch.duartesantos.opengym;

import java.io.File;
import java.nio.file.Files;

public final class VerifyPatch {
    public static void main(String[] args) throws Exception {
        File target = new File(args[2]);
        File restored = new File(args[3]);
        ApkDelta.apply(new File(args[0]), new File(args[1]), restored, Math.toIntExact(target.length()));
        if (Files.mismatch(restored.toPath(), target.toPath()) != -1) {
            throw new IllegalStateException("Restored APK differs from signed APK");
        }
    }
}

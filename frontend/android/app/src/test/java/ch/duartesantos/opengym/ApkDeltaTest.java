package ch.duartesantos.opengym;

import static org.junit.Assert.*;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.zip.GZIPOutputStream;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class ApkDeltaTest {
    @Rule public TemporaryFolder temp = new TemporaryFolder();
    private File base, patch, target;
    private final byte[] original = {0, 1, 2, 3, 4};

    @Before public void setUp() throws Exception {
        base = temp.newFile();
        Files.write(base.toPath(), original);
        patch = temp.newFile();
        target = new File(temp.getRoot(), "out.apk");
    }

    private void writePatch(int offset, int length) throws Exception {
        try (DataOutputStream out = new DataOutputStream(new GZIPOutputStream(new FileOutputStream(patch)))) {
            out.writeBytes("OGD1");
            out.write(MessageDigest.getInstance("SHA-256").digest(original));
            out.writeInt(1);
            out.writeInt(offset);
            out.writeInt(length);
            out.writeByte(8);
            out.writeInt(1);
            out.writeInt(0);
            out.writeInt(0);
            out.writeByte(9);
        }
    }

    @Test public void literalAndCopy() throws Exception {
        writePatch(1, 3);
        ApkDelta.apply(base, patch, target, 5);
        assertArrayEquals(new byte[]{8, 1, 2, 3, 9}, Files.readAllBytes(target.toPath()));
        assertArrayEquals(original, Files.readAllBytes(base.toPath()));
    }

    @Test public void checksExpectedDigest() throws Exception {
        Files.write(base.toPath(), "hello world".getBytes("UTF-8"));
        ApkDelta.verify(base, "b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9");
        assertThrows(IOException.class, () -> ApkDelta.verify(base, null));
        assertThrows(IOException.class, () -> ApkDelta.verify(base, "0".repeat(64)));
    }

    @Test public void wrongBaseOrTruncatedPatch() throws Exception {
        writePatch(1, 3);
        Files.write(base.toPath(), new byte[]{0, 1, 2, 3, 5});
        assertThrows(IOException.class, () -> ApkDelta.apply(base, patch, target, 5));
        Files.write(base.toPath(), original);
        Files.write(patch.toPath(), java.util.Arrays.copyOf(Files.readAllBytes(patch.toPath()), 43));
        assertThrows(IOException.class, () -> ApkDelta.apply(base, patch, target, 5));
        assertFalse(target.exists());
    }

    @Test public void invalidRangesAndSizes() throws Exception {
        for (int[] fields : new int[][]{{-1, 3}, {1, -3}, {3, 3}, {1, Integer.MAX_VALUE}}) {
            writePatch(fields[0], fields[1]);
            assertThrows(IOException.class, () -> ApkDelta.apply(base, patch, target, 5));
            assertFalse(target.exists());
        }
        writePatch(1, 3);
        for (int size : new int[]{0, 4, 6, Integer.MAX_VALUE}) {
            assertThrows(IOException.class, () -> ApkDelta.apply(base, patch, target, size));
            assertFalse(target.exists());
        }
    }
}

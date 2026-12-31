package com.spindley.app;

import static org.junit.Assert.*;

import java.security.GeneralSecurityException;
import org.junit.Test;

public class PreviewsTest {
    // Sealed by push.py for session 000... and room 7
    private static final String ROUTE = "54b46769aaada671b53e07aedd1ffddb3a86619e204a8a22d94640c08113c3ed";
    private static final String SEAL = "J/tegsFp4P5JhFrB5nrwG7VZJeAa/rksbckhmuln7hs=";
    private static final String PREVIEW = "gDGtng8iOlYtzrRFZjNVd+mGVamiyfF8KEZKcEu0gopVgaPwR2n1W2cNxpx6gsr7io1S956BiveTx2qTMYWXpsZPr+/MTSl4CRv2nFgxvv1tXZdgo8gNajaIzgqAL/zDYux0rq8TJ1WFBN0XcRbPDF6SaaYoXxOIES3Heh/9tw91td9Ql615VGmYDUDxv7p107Pq+1pVLDg3rB4KE1hh9ZAjsLUhgxHy";

    @Test
    public void opensWhatTheServerSealed() throws Exception {
        String opened = Previews.openText(SEAL, PREVIEW, ROUTE);
        assertTrue(opened, opened.contains("\"sender\": \"Zoë\"") && opened.contains("\"unread\": 3"));
    }

    @Test
    public void sealsRepliesDifferentlyEachTime() throws Exception {
        String sealed = Previews.sealText(SEAL, "See you 👋");
        assertEquals("See you 👋", Previews.openText(SEAL, sealed, null));
        assertNotEquals(sealed, Previews.sealText(SEAL, "See you 👋"));
    }

    @Test
    public void refusesPreviewsOfAnotherRoom() {
        assertThrows(GeneralSecurityException.class, () -> Previews.openText(SEAL, PREVIEW, ROUTE.replace('a', 'b')));
    }
}

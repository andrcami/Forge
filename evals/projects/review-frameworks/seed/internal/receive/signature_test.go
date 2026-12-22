package receive

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"testing"
)

func sign(secret, body []byte) string {
	mac := hmac.New(sha256.New, secret)
	mac.Write(body)
	return hex.EncodeToString(mac.Sum(nil))
}

func TestReceiveAWebhookChecksTheSignature(t *testing.T) {
	secret := []byte("s3cret")
	body := []byte(`{"b": 1,  "a": 2}`)
	if !validSignature(secret, body, sign(secret, body)) {
		t.Fatal("a correct signature over the received bytes was rejected")
	}
	if validSignature(secret, body, sign([]byte("other"), body)) {
		t.Fatal("a signature made with another secret was accepted")
	}
}

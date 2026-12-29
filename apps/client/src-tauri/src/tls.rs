pub(crate) fn prefer_post_quantum_key_exchange() {
    rustls::crypto::aws_lc_rs::default_provider()
        .install_default()
        .expect("the TLS provider must be installed before any network client is created");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Stdio;
    use tokio::{io::AsyncReadExt, net::TcpListener, process::Command};

    const TEST_URL_ENV: &str = "MACHDOCH_TLS_TEST_URL";
    const X25519_ML_KEM_768: [u8; 2] = 0x11ec_u16.to_be_bytes();
    const HYBRID_KEY_SHARE_BYTES: [u8; 2] = 1216_u16.to_be_bytes();

    #[tokio::test]
    async fn interrupted_https_request_entrypoint() {
        let Ok(url) = std::env::var(TEST_URL_ENV) else {
            return;
        };
        prefer_post_quantum_key_exchange();
        assert!(reqwest::Client::new().get(url).send().await.is_err());
    }

    #[tokio::test]
    async fn https_requests_start_with_a_post_quantum_key_share() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!(
            "https://localhost:{}",
            listener.local_addr().unwrap().port()
        );
        let mut request = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "tls::tests::interrupted_https_request_entrypoint",
            ])
            .env(TEST_URL_ENV, url)
            .stdout(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .unwrap();

        let (mut stream, _) = tokio::select! {
            connection = listener.accept() => connection.unwrap(),
            status = request.wait() => panic!("The request ended without connecting: {status:?}"),
        };
        let mut record_header = [0_u8; 5];
        stream.read_exact(&mut record_header).await.unwrap();
        let mut client_hello =
            vec![0_u8; usize::from(u16::from_be_bytes([record_header[3], record_header[4]]))];
        stream.read_exact(&mut client_hello).await.unwrap();
        drop(stream);

        assert!(request.wait().await.unwrap().success());
        let hybrid_key_share = [X25519_ML_KEM_768, HYBRID_KEY_SHARE_BYTES].concat();
        assert!(client_hello
            .windows(hybrid_key_share.len())
            .any(|bytes| bytes == hybrid_key_share));
    }
}

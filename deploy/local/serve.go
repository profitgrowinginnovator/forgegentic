package main

import (
	"log"
	"net/http"
	"os"
	"time"
)

func main() {
	if _, err := os.Stat("/site/index.html"); err != nil {
		log.Fatal(err)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) {
		if _, err := os.Stat("/site/index.html"); err != nil {
			http.Error(w, "site unavailable", http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = w.Write([]byte("healthy\n"))
	})
	mux.HandleFunc("/api/", http.NotFound)
	mux.Handle("/", http.FileServer(http.Dir("/site")))
	server := &http.Server{Addr: ":8080", Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	log.Fatal(server.ListenAndServe())
}

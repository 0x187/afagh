package archive

// Online-exam evidence helpers (webcam shots, answer files): presigned GET
// and object deletion for the 30-day webcam retention purge.

import (
	"context"
	"errors"
	"net/url"
	"time"

	"github.com/minio/minio-go/v7"
)

// PresignedGet returns a time-limited download URL for an object.
func (s *Store) PresignedGet(ctx context.Context, key string, ttl time.Duration) (string, error) {
	if s == nil || s.Client == nil {
		return "", errors.New("آرشیو فایل پیکربندی نشده است (S3/MinIO).")
	}
	u, err := s.Client.PresignedGetObject(ctx, s.Bucket, key, ttl, url.Values{})
	if err != nil {
		return "", err
	}
	return u.String(), nil
}

// Delete removes an object (idempotent).
func (s *Store) Delete(ctx context.Context, key string) error {
	if s == nil || s.Client == nil {
		return errors.New("آرشیو فایل پیکربندی نشده است (S3/MinIO).")
	}
	return s.Client.RemoveObject(ctx, s.Bucket, key, minio.RemoveObjectOptions{})
}
